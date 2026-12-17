// Launched by the authenticated helper with the product ID of a known Sony
// Hi-MD recorder. Only inspect services below that exact USB device.
#import <Foundation/Foundation.h>
#import <IOKit/IOKitLib.h>
#import <IOUSBHost/IOUSBHost.h>
#include <unistd.h>

static int fail(NSString *message, NSError *error) {
    fprintf(stderr, "%s %s\n", message.UTF8String, error ? error.description.UTF8String : "");
    return 1;
}

static id property(io_service_t service, NSString *key) {
    return CFBridgingRelease(IORegistryEntryCreateCFProperty(service, (__bridge CFStringRef)key, NULL, 0));
}

static io_service_t storageInterface(io_service_t device) {
    io_iterator_t it;
    if (IORegistryEntryGetChildIterator(device, kIOServicePlane, &it)) return 0;
    io_service_t child;
    while ((child = IOIteratorNext(it))) {
        if (IOObjectConformsTo(child, "IOUSBHostInterface") &&
            [property(child, @"bInterfaceClass") isEqual:@8] &&
            [property(child, @"bInterfaceProtocol") isEqual:@80] &&
            [property(child, @"bInterfaceNumber") isEqual:@0]) break;
        IOObjectRelease(child);
    }
    IOObjectRelease(it);
    return child;
}

static BOOL unmountRecorder(io_service_t device) {
    io_iterator_t it;
    if (IORegistryEntryCreateIterator(device, kIOServicePlane, kIORegistryIterateRecursively, &it)) return NO;
    NSMutableArray *disks = [NSMutableArray array];
    io_service_t child;
    while ((child = IOIteratorNext(it))) {
        if (IOObjectConformsTo(child, "IOMedia") && [property(child, @"Whole") boolValue])
            [disks addObject:property(child, @"BSD Name") ?: @""];
        IOObjectRelease(child);
    }
    IOObjectRelease(it);
    if (disks.count != 1) return NO;
    NSString *disk = disks.firstObject;
    if ([disk rangeOfString:@"^disk[0-9]+$" options:NSRegularExpressionSearch].location == NSNotFound) return NO;
    // Never force an unmount. diskutil's output must stay off our binary pipe.
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/sbin/diskutil"];
    task.arguments = @[@"unmountDisk", [@"/dev/" stringByAppendingString:disk]];
    task.standardOutput = NSFileHandle.fileHandleWithNullDevice;
    if (![task launchAndReturnError:nil]) return NO;
    [task waitUntilExit];
    return task.terminationStatus == 0;
}

// stdin: opcode, length, optional OUT bytes. stdout: status, count, optional
// IN bytes. All header fields are little-endian uint32 on both Mac targets.
static int serve(IOUSBHostInterface *iface) {
    NSError *error = nil;
    IOUSBHostPipe *in = nil, *out = nil;
    const IOUSBEndpointDescriptor *ep = NULL;
    uint32_t endpoints[2] = {0};
    while ((ep = IOUSBGetNextEndpointDescriptor(iface.configurationDescriptor, iface.interfaceDescriptor,
                                                (const IOUSBDescriptorHeader *)ep))) {
        if ((ep->bmAttributes & 3) != 2) continue;
        IOUSBHostPipe *pipe = [iface copyPipeWithAddress:ep->bEndpointAddress error:&error];
        if (!pipe) return fail(@"Cannot open endpoint", error);
        BOOL input = ep->bEndpointAddress & 128 ? YES : NO;
        endpoints[input ? 0 : 1] = ep->bEndpointAddress & 15;
        if (input) in = pipe;
        else out = pipe;
    }
    if (!in || !out) return fail(@"Missing Hi-MD bulk endpoints", nil);
    fwrite(endpoints, sizeof(endpoints), 1, stdout);
    fflush(stdout);
    uint32_t h[2];
    while (fread(h, sizeof(h), 1, stdin) == 1) {
        @autoreleasepool {
            uint32_t op = h[0], size = h[1];
            if (size > 4 * 1024 * 1024 || (op == 3 && size != 1) || (op >= 4 && size)) return 2;
            NSMutableData *buf = [NSMutableData dataWithLength:size];
            NSUInteger count = 0;
            BOOL ok = NO;
            error = nil;
            if (op == 2 && fread(buf.mutableBytes, 1, size, stdin) != size) return 3;
            switch (op) {
                case 1: case 2:
                    ok = [(op == 1 ? in : out) sendIORequestWithData:buf bytesTransferred:&count
                                                   completionTimeout:30 error:&error];
                    break;
                case 3: {
                    IOUSBDeviceRequest lun = {0xa1, 0xfe, 0, 0, 1};
                    ok = [iface sendDeviceRequest:lun data:buf bytesTransferred:&count completionTimeout:10 error:&error];
                    break;
                }
                case 4: {
                    // Bulk-only reset is a zero-length OUT request. The RH1
                    // needs a pause and both pipes cleared before reuse.
                    IOUSBDeviceRequest reset = {0x21, 0xff, 0, 0, 0};
                    ok = [iface sendDeviceRequest:reset data:nil bytesTransferred:&count completionTimeout:10 error:&error];
                    usleep(150000);
                    if (ok) ok = [in clearStallWithError:&error];
                    if (ok) ok = [out clearStallWithError:&error];
                    break;
                }
                case 5: case 6:
                    ok = [(op == 5 ? in : out) clearStallWithError:&error];
                    break;
                default: return 4;
            }
            if (count > size) return 5;
            uint32_t result[2] = {ok ? 0 : ((uint32_t)error.code == kIOReturnTimeout ? 2 : 1), (uint32_t)count};
            fwrite(result, sizeof(result), 1, stdout);
            if ((op == 1 || op == 3) && count) fwrite(buf.bytes, 1, count, stdout);
            fflush(stdout);
        }
    }
    return 0;
}

// The parent holds libusb's capture until this process exits. After
// detach the replacement interface can take a moment to register.
static int openStorage(io_service_t service) {
    NSError *error = nil;
    for (int i = 0; i < 30; i++) {
        usleep(100000);
        io_service_t storage = storageInterface(service);
        if (!storage) continue;
        IOUSBHostInterface *iface = [[IOUSBHostInterface alloc] initWithIOService:storage
            options:IOUSBHostObjectInitOptionsNone queue:nil error:&error interestHandler:nil];
        IOObjectRelease(storage);
        if (!iface) continue;
        int status = serve(iface);
        [iface destroy];
        return status;
    }
    return fail(@"Cannot open Hi-MD interface", error);
}

int main(int argc, char **argv) {
    @autoreleasepool {
        BOOL unmount = argc == 3 && !strcmp(argv[2], "--unmount");
        BOOL probe = argc == 3 && !strcmp(argv[2], "--ready");
        if (!probe && !unmount && argc != 2) return 1;
        CFMutableDictionaryRef match = [IOUSBHostDevice createMatchingDictionaryWithVendorID:@(0x054c)
            productID:@(atoi(argv[1])) bcdDevice:nil deviceClass:nil deviceSubclass:nil deviceProtocol:nil
            speed:nil productIDArray:nil];
        io_iterator_t it;
        if (IOServiceGetMatchingServices(kIOMainPortDefault, match, &it)) return 1;
        io_service_t service = IOIteratorNext(it);
        io_service_t other = IOIteratorNext(it);
        IOObjectRelease(it);
        if (!service || other) return fail(@"Connect exactly one Hi-MD recorder.", nil);
        int status = 0;
        if (probe) {
            // USB enumeration precedes media discovery. A BSD device is
            // sufficient for Direct USB even if Finder hasn't mounted it.
            io_service_t storage = storageInterface(service);
            id disk = CFBridgingRelease(IORegistryEntrySearchCFProperty(service, kIOServicePlane,
                CFSTR("BSD Name"), NULL, kIORegistryIterateRecursively));
            if (!storage || !disk) status = 2;
            if (storage) IOObjectRelease(storage);
        } else if (unmount) {
            // Retry in the orchestrator so a mode change can cancel the wait.
            io_service_t storage = storageInterface(service);
            if (!storage) return fail(@"Hi-MD recorder disconnected.", nil);
            IOObjectRelease(storage);
            if (!unmountRecorder(service)) status = 3;
        } else {
            status = openStorage(service);
        }
        IOObjectRelease(service);
        return status;
    }
}
