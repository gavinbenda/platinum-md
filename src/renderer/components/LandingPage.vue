<template>
  <div class="cyber-ui flex h-screen text-cyan-50 font-mono overflow-hidden relative selection:bg-cyan-500 selection:text-black">

    <!-- Background: near-black base, a soft light sheen from the bottom-right,
         accent glows (cyan = files, red = disc), film grain and an edge vignette.
         Fine patterns (grids, grooves) only show in the narrow gutters and turn
         into moire there, so the background deliberately stays smooth. -->
    <div class="absolute inset-0 bg-[#03050a] pointer-events-none"></div>
    <div class="bg-disc-sheen absolute inset-0 pointer-events-none"></div>
    <div class="absolute top-1/4 left-[8%] w-[520px] h-[520px] rounded-full bg-cyan-500/[0.06] blur-[140px] pointer-events-none"></div>
    <div class="absolute top-1/3 right-[6%] w-[520px] h-[520px] rounded-full bg-red-500/[0.05] blur-[140px] pointer-events-none"></div>
    <div class="bg-grain absolute inset-0 pointer-events-none"></div>
    <div class="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(0,0,0,0.6)_100%)]"></div>

    <!-- Sidebar -->
    <!-- pb-6 matches the body's p-6, so the settings button's bottom edge lines up with the panels -->
    <aside class="w-20 flex flex-col items-center pt-6 pb-6 border-r border-cyan-500/10 bg-black/60 backdrop-blur-md z-30">
      <!-- MiniDisc artwork (rendered with art/render_minidisc.py); still, no glow -->
      <img src="~@/assets/minidisc.png" alt="" class="w-12 h-12 object-contain">
      <!-- Utility buttons, labelled so their purpose is obvious; the app has a single view, so no nav -->
      <nav class="mt-auto flex flex-col gap-3">
        <button v-for="item in sidebarItems" :key="item.label" @click="item.action" :title="item.title"
                class="w-14 py-2 flex flex-col items-center gap-1.5 border border-transparent text-slate-500 hover:text-cyan-300 hover:border-cyan-500/30 hover:bg-cyan-500/5 transition-colors">
          <i class="fas text-base" :class="item.icon"></i>
          <span class="text-[8px] font-black uppercase tracking-widest">{{ item.label }}</span>
        </button>
      </nav>
    </aside>

    <main class="flex-1 flex flex-col relative">
      <!-- Header -->
      <!-- Three columns with equal outer widths keep the transport controls at the true centre -->
      <header class="h-24 border-b border-cyan-500/10 grid grid-cols-[1fr_auto_1fr] items-center gap-6 px-10 bg-black/80 backdrop-blur-xl relative z-40">
        <div class="flex items-center select-none">
          <img src="~@/assets/logo.svg" alt="Platinum MD" class="h-10 w-auto drop-shadow-[0_0_10px_rgba(255,255,255,0.15)]">
        </div>

        <div class="flex items-center justify-center min-w-[340px]">
          <!-- Transport controls: same skewed button language as the panel actions -->
          <div v-if="!isTransferring" class="flex items-center gap-2" :class="{ 'opacity-40': !canPlay }" :title="canPlay ? '' : playbackHint">
            <button @click="runAction('previous')" :disabled="!canPlay" title="Previous track" class="transport-btn"><i class="fas fa-backward-step skew-x-[12deg]"></i></button>
            <button @click="runAction('stop')" :disabled="!canPlay" title="Stop" class="transport-btn"><i class="fas fa-stop skew-x-[12deg]"></i></button>
            <button @click="runAction('play')" :disabled="!canPlay" title="Play"
                    class="h-10 w-16 flex items-center justify-center skew-x-[-12deg] border border-cyan-300 bg-cyan-500 text-black hover:bg-white hover:border-white shadow-[0_0_18px_rgba(34,211,238,0.35)] transition-colors">
              <i class="fas fa-play skew-x-[12deg]"></i>
            </button>
            <button @click="runAction('pause')" :disabled="!canPlay" title="Pause" class="transport-btn"><i class="fas fa-pause skew-x-[12deg]"></i></button>
            <button @click="runAction('next')" :disabled="!canPlay" title="Next track" class="transport-btn"><i class="fas fa-forward-step skew-x-[12deg]"></i></button>
          </div>

          <!-- Transfer progress: this track (thick, red) and the whole batch (thin, one block per track) -->
          <div v-else class="flex flex-col w-full max-w-md animate-in fade-in slide-in-from-top-2 duration-500">
            <div class="flex items-baseline gap-3">
              <span class="flex-1 min-w-0 truncate text-[12px] font-bold text-white" :title="transferStatus">{{ transferTitle }}</span>
              <span class="text-2xl font-black text-white tabular-nums tracking-tighter">
                {{ Math.floor(shown.overall) }}<span class="text-xs text-cyan-500 ml-0.5">%</span>
              </span>
            </div>
            <div class="flex items-center gap-2 mt-1.5">
              <span class="progress-key">Track</span>
              <div class="progress-slot h-2.5 flex-1">
                <div class="progress-fill progress-red" :style="{ width: shown.track + '%' }"></div>
              </div>
              <span class="progress-value">{{ Math.floor(shown.track) }}%</span>
            </div>
            <div v-if="batch" class="flex items-center gap-2 mt-1.5">
              <span class="progress-key">Batch</span>
              <div class="flex-1 flex gap-[3px] h-1">
                <div v-for="i in batch.total" :key="'batch-' + i" class="progress-slot flex-1">
                  <div v-if="i - 1 <= batch.index" class="progress-fill progress-cyan" :class="{ 'progress-tipless': i - 1 < batch.index }"
                       :style="{ width: (i - 1 < batch.index ? 100 : shown.track) + '%' }"></div>
                </div>
              </div>
              <span class="progress-value">{{ batch.index + 1 }}/{{ batch.total }}</span>
            </div>
            <span v-if="transferError" class="mt-1 text-[9px] font-bold text-red-400 truncate">{{ transferError }}</span>
          </div>
        </div>

        <div class="flex justify-end">
          <div class="text-right border-l border-cyan-500/10 pl-6">
            <div class="flex items-center justify-end gap-3 text-xs font-bold tracking-widest uppercase whitespace-nowrap" :class="deviceName ? 'text-cyan-400' : 'text-slate-600'">
              <div class="flex flex-col items-end gap-1.5">
                <mode-logo :mode="mode" class="text-white"></mode-logo>
                {{ deviceName || 'No device' }}
              </div>
              <!-- Transfer mode: click to change it (and the device type) without opening Settings -->
              <div class="relative" ref="modeMenu">
                <button @click="modeMenuOpen = !modeMenuOpen" :disabled="isBusy" title="Transfer mode"
                        class="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-black border transition-colors disabled:opacity-40"
                        :class="modeMenuOpen ? 'border-cyan-300 text-white bg-cyan-500/15' : 'border-cyan-500/30 text-cyan-300 hover:border-cyan-300 hover:text-white'">
                  {{ mode === 'himd' ? himdUploadFormat : conversionMode }}
                  <i class="fas fa-chevron-down text-[8px] transition-transform" :class="{ 'rotate-180': modeMenuOpen }"></i>
                </button>
                <!-- Transfer menu: the device type, how tracks are sent, and how they come back.
                     Options that don't apply to this mode or recorder are left out. -->
                <div v-if="modeMenuOpen" class="absolute right-0 top-full mt-2 w-[480px] z-50 bg-[#0b0d16] border border-cyan-500/30 shadow-[0_12px_30px_rgba(0,0,0,0.6)] text-left normal-case tracking-normal">
                  <div class="flex items-center gap-3 px-4 pt-3 pb-3">
                    <p class="menu-h m-0">Device</p>
                    <div class="flex flex-1 gap-1">
                      <button v-for="option in [{ value: 'md', label: 'NetMD' }, { value: 'himd', label: 'Hi-MD' }]" :key="option.value" @click="mode = option.value"
                              class="mode-choice" :aria-label="option.label" :aria-pressed="mode === option.value">
                        <mode-logo :mode="option.value"></mode-logo>
                        <i v-if="mode === option.value" class="fas fa-check"></i>
                      </button>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 border-t border-slate-800">
                    <!-- Send to disc -->
                    <div class="py-3 border-r border-slate-800">
                      <p class="menu-h px-4 mb-1.5">Send to disc</p>
                      <button v-for="option in transferModeOptions" :key="option.value" @click="pickTransferMode(option)" :disabled="option.disabled"
                              class="menu-row">
                        <i class="fas fa-check text-[9px] w-3" :class="option.active ? 'text-cyan-400' : 'text-transparent'"></i>
                        <span class="w-16 shrink-0 whitespace-nowrap text-[11px] font-black text-white">{{ option.label }}</span>
                        <span class="text-[10px] text-slate-500 whitespace-nowrap">{{ option.hint }}</span>
                      </button>
                      <template v-if="mode === 'md'">
                        <button v-if="['LP2', 'LP4'].includes(conversionMode)" @click="gaplessSP = !gaplessSP" :disabled="!gaplessAvailable" :title="gaplessHint" class="menu-row mt-1.5">
                          <i class="text-[10px] w-3" :class="gaplessSP && gaplessAvailable ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                          <span class="text-[11px] font-black text-white">Gapless</span>
                          <span class="menu-e" title="Experimental">E</span>
                        </button>
                        <button v-if="conversionMode === 'SP' && (deviceName === 'Sony MZ-N910' || gaplessSpAlbum)" @click="gaplessSpAlbum = !gaplessSpAlbum" class="menu-row mt-1.5"
                                title="Record one continuous album and add track marks. Requires a blank standard MD in an MZ-N910.">
                          <i class="text-[10px] w-3" :class="gaplessSpAlbum ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                          <span class="text-[11px] font-black text-white">Gapless SP album</span>
                          <span class="menu-e" title="Experimental">E</span>
                        </button>
                        <button v-if="conversionMode === 'SP' && fasterSpCandidate" @click="fasterSp = !fasterSp" class="menu-row mt-1.5"
                                title="On Type-S recorders a temporary patch to the recorder's memory speeds up SP uploads; other recorders transfer as usual.">
                          <i class="text-[10px] w-3" :class="fasterSp ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                          <span class="text-[11px] font-black text-white">Faster SP</span>
                          <span class="menu-e" title="Experimental">E</span>
                        </button>
                      </template>
                      <div v-else class="px-4 pt-2.5">
                        <p class="m-0 mb-1 text-[9px] text-slate-500">Access</p>
                        <div class="flex gap-1">
                          <button v-for="option in [{ value: 'filesystem', label: 'Mounted drive' }, { value: 'direct', label: 'Direct USB' }]" :key="option.value" @click="himdAccessMode = option.value"
                                  class="menu-chip flex-1" :class="{ 'menu-chip-on': himdAccessMode === option.value }">{{ option.label }}</button>
                        </div>
                      </div>
                    </div>
                    <!-- Download to computer -->
                    <div class="py-3">
                      <p class="menu-h px-4 mb-1.5">Download to computer</p>
                      <div class="grid grid-cols-2 gap-1 px-4">
                        <button v-for="option in [{ value: 'FLAC', label: 'FLAC' }, { value: 'WAV', label: 'WAV' }, { value: 'MP3', label: 'MP3' }, { value: 'RAW', label: 'Original' }]" :key="option.value"
                                @click="downloadFormat = option.value" class="menu-chip" :class="{ 'menu-chip-on': downloadFormat === option.value }">{{ option.label }}</button>
                      </div>
                      <button @click="chooseDownloadDir" :title="downloadDir" class="w-full flex items-center gap-2 px-4 pt-2.5 pb-1 text-left text-[10px] text-slate-400 hover:text-white">
                        <i class="fas fa-folder text-[9px] text-cyan-700"></i>
                        <span class="flex-1 min-w-0 truncate">{{ shortDownloadDir }}</span>
                        <span class="text-[9px] text-cyan-500">Change</span>
                      </button>
                      <button @click="useSonicStageNos = !useSonicStageNos" class="menu-row" title="Saves files as 001-Title">
                        <i class="text-[10px] w-3" :class="useSonicStageNos ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                        <span class="text-[11px] text-slate-200">Number files</span>
                      </button>
                      <button @click="openAfterDownload = !openAfterDownload" class="menu-row" title="Opens the folder with the downloaded file selected">
                        <i class="text-[10px] w-3" :class="openAfterDownload ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                        <span class="text-[11px] text-slate-200">Show when done</span>
                      </button>
                      <button v-if="mode === 'md' && serviceDownloadNeeded" @click="factoryDownload = !factoryDownload" class="menu-row"
                              :title="'The ' + deviceName + ' can\'t send tracks back the usual way; this reads them through its service mode. Slower.'">
                        <i class="text-[10px] w-3" :class="factoryDownload ? 'fas fa-square-check text-cyan-400' : 'far fa-square text-slate-600'"></i>
                        <span class="text-[11px] text-slate-200">Service mode download</span>
                        <span class="menu-e" title="Experimental">E</span>
                      </button>
                    </div>
                  </div>
                  <button @click="modeMenuOpen = false; showSettingsModal(mode === 'himd' ? 2 : 1)"
                          class="w-full px-4 py-2 text-left text-xs text-cyan-300 hover:text-white border-t border-slate-800">More options in Settings…</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      <!-- Body -->
      <div class="flex-1 grid grid-cols-2 p-6 gap-6 overflow-hidden">
        <directory-listing></directory-listing>
        <net-md-listing></net-md-listing>
      </div>
    </main>

    <connection-strip :status="recorderStatus" :busy="isBusy" :corner="stripCorner"></connection-strip>

    <!-- Settings: settings apply as you change them and are saved when the window closes -->
    <history-panel ref="history"></history-panel>
    <disc-locked-modal></disc-locked-modal>

    <!-- Update ready (src/main/updater.js) -->
    <div v-if="showUpdateNotice" class="fixed bottom-6 right-6 z-40 w-80 bg-[#0b0d16] border border-cyan-500/40 shadow-[0_12px_30px_rgba(0,0,0,0.6)] p-4">
      <div class="flex items-start gap-3">
        <i class="fas fa-arrow-alt-circle-up text-cyan-400 mt-0.5"></i>
        <div class="flex-1 min-w-0">
          <p class="m-0 text-[12px] font-bold text-white">Version {{ update.version }} is {{ linuxUpdateFailed ? 'unavailable' : update.state === 'ready' ? 'ready to install' : 'available' }}</p>
          <p v-if="update.notes" class="m-0 mt-1 text-[11px] text-slate-400 leading-snug line-clamp-4 whitespace-pre-line">{{ update.notes }}</p>
          <p class="m-0 mt-1 text-[11px] text-slate-500">{{ updateHint }}</p>
        </div>
      </div>
      <div class="flex justify-end gap-2 mt-3">
        <button @click="dismissedVersion = update.version" class="settings-btn">{{ update.state === 'ready' && !update.linuxFormat ? 'On quit' : 'Later' }}</button>
        <button v-if="update.state === 'available'" @click="downloadUpdate" class="settings-btn settings-btn-primary">Update</button>
        <button v-else-if="update.state === 'ready'" @click="installUpdate" :disabled="restartBlocked" class="settings-btn settings-btn-primary disabled:opacity-40">Restart &amp; Update</button>
        <button v-else-if="linuxUpdateFailed" @click="checkForUpdates" class="settings-btn settings-btn-primary">Check again</button>
        <button v-else @click="openReleases" class="settings-btn settings-btn-primary">Download</button>
      </div>
    </div>

    <b-modal ref="settings-modal" size="xl" centered hide-header hide-footer body-class="!p-0" content-class="cyber-ui settings-shell" @hide="saveSettings" @hidden="settingsNotice = null">
      <div class="flex h-[600px] max-h-[85vh] text-slate-200 settings-layout">
        <nav class="w-52 shrink-0 overflow-y-auto custom-scrollbar bg-black/50 border-r border-cyan-500/10 py-6 flex flex-col">
          <p class="px-6 mb-5 text-[10px] font-black tracking-[0.35em] text-cyan-500 uppercase">Settings</p>
          <button v-for="(tab, i) in settingsTabs" :key="tab.label" @click="settingsTabIndex = i"
                  :aria-pressed="settingsTabIndex === i" class="flex items-center gap-3 px-5 py-3 text-left text-[13px] font-semibold border-l-2 transition-colors"
                  :class="settingsTabIndex === i ? 'border-cyan-400 bg-cyan-400/[0.06] text-white' : 'border-transparent text-slate-400 hover:text-slate-200'">
            <i class="fas w-4 text-center" :class="[tab.icon, settingsTabIndex === i ? 'text-cyan-400' : '']"></i>{{ tab.label }}
          </button>
          <p class="mt-auto px-6 text-[9px] text-slate-600 tracking-widest">PLATINUM-MD v{{ appVersion }}</p>
        </nav>

        <section class="flex-1 flex flex-col min-w-0 bg-[#060a14]">
          <div class="settings-heading">
            <h2>{{ settingsTabs[settingsTabIndex].heading || settingsTabs[settingsTabIndex].label }}</h2>
            <mode-logo v-if="settingsTabIndex === 1 || settingsTabIndex === 2" :mode="settingsTabIndex === 1 ? 'md' : 'himd'"></mode-logo>
          </div>
          <div :key="settingsTabIndex" class="settings-pane flex-1 overflow-auto custom-scrollbar px-7 py-5">

            <!-- Device -->
            <template v-if="settingsTabIndex === 0">
              <h3 class="settings-h">Device type</h3>
              <div class="settings-options">
                <setting-option v-model="mode" name="mode" value="md" label="MiniDisc (NetMD)" hint="For standard MiniDiscs and MDLP discs."></setting-option>
                <setting-option v-model="mode" name="mode" value="himd" label="Hi-MD" hint="For Hi-MD formatted discs."></setting-option>
              </div>

              <p class="settings-note">When a recorder connects, Platinum-MD automatically matches its mode.</p>

              <template v-if="mode === 'himd'">
                <div class="settings-callout">
                  Try writing to a spare Hi-MD disc first, especially over Direct USB.
                </div>

                <h3 class="settings-h">Hi-MD access</h3>
                <div class="settings-options">
                  <setting-option v-model="himdAccessMode" name="himd-access" value="filesystem" label="Mounted drive" hint="Opens the disc as a drive. Uploads MP3 only."></setting-option>
                  <setting-option v-model="himdAccessMode" name="himd-access" value="direct" label="Direct USB" tag="Experimental" tag-variant="warn" hint="Uploads MP3, Hi-SP, Hi-LP, LP2, LP4 and PCM."></setting-option>
                </div>
                <div v-if="himdAccessMode === 'direct'" class="settings-callout">
                  <template v-if="osPlatform === 'darwin'">Close files on the Hi-MD drive first. macOS will ask for administrator permission to unmount it and connect directly.</template>
                  <template v-else-if="osPlatform === 'win32'">On Windows, Direct USB needs the recorder's USB driver replaced with WinUSB (e.g. with Zadig).</template>
                  <template v-else>Unmount the disc before connecting directly.</template>
                </div>

                <template v-if="himdAccessMode === 'filesystem'">
                  <h3 class="settings-h">Hi-MD drive</h3>
                  <div class="flex items-center gap-3">
                    <code class="settings-path">{{ himdPath || 'Not set' }}</code>
                    <button @click="chooseHiMDPath" class="settings-btn"><i class="fas fa-folder-open mr-2"></i>Choose</button>
                  </div>
                  <p class="settings-note">The recorder appears as a drive when connected, e.g. <code>E:</code> or <code>/Volumes/NO NAME/</code>.</p>
                </template>
              </template>
            </template>

            <!-- MD transfers -->
            <template v-if="settingsTabIndex === 1">
              <h3 class="settings-h">Recording mode</h3>
              <div class="settings-options settings-options-three">
                <setting-option v-model="conversionMode" name="conversion" value="SP" label="SP" hint="80 min · Standard play"></setting-option>
                <setting-option v-model="conversionMode" name="conversion" value="SP Mono" label="SP Mono" hint="160 min · Compatible recorders only"></setting-option>
                <setting-option v-model="conversionMode" name="conversion" value="LP2" label="LP2" hint="160 min · 132 kbps"></setting-option>
                <setting-option v-model="conversionMode" name="conversion" value="LP2 105" label="LP2 · 105" hint="160 min · 105 kbps"></setting-option>
                <setting-option v-model="conversionMode" name="conversion" value="LP4" label="LP4" hint="320 min · 66 kbps"></setting-option>
              </div>
              <p v-if="conversionMode === 'SP Mono'" class="settings-note">Mixes both channels to mono. Requires a temporary recorder patch. Unsupported devices stop before recording.</p>
              <p v-if="conversionMode === 'LP2 105'" class="settings-note">Platinum-ATRAC at 105 kbps uses the same disc space as LP2 at 132 kbps. Gapless transfer is unavailable.</p>
              <p class="settings-note">Times are for an 80-minute disc. Your recorder encodes SP. LP2 and LP4 need an MDLP player.</p>
            </template>

            <!-- Hi-MD transfers -->
            <template v-if="settingsTabIndex === 2">
              <h3 class="settings-h">Upload format</h3>
              <div class="settings-options settings-options-three">
                <setting-option v-model="himdUploadFormat" name="himd-format" value="MP3" label="MP3" hint="Both access modes"></setting-option>
                <setting-option v-model="himdUploadFormat" name="himd-format" value="Hi-SP" label="Hi-SP" hint="ATRAC3plus · 256 kbps" :disabled="himdAccessMode !== 'direct'"></setting-option>
                <setting-option v-model="himdUploadFormat" name="himd-format" value="Hi-LP" label="Hi-LP" hint="ATRAC3plus · 64 kbps" :disabled="himdAccessMode !== 'direct'"></setting-option>
                <setting-option v-model="himdUploadFormat" name="himd-format" value="PCM" label="PCM" hint="Uncompressed CD audio" :disabled="himdAccessMode !== 'direct'"></setting-option>
                <setting-option v-model="himdUploadFormat" name="himd-format" value="LP2" label="LP2" hint="ATRAC3 · 132 kbps" :disabled="himdAccessMode !== 'direct'"></setting-option>
                <setting-option v-model="himdUploadFormat" name="himd-format" value="LP4" label="LP4" hint="ATRAC3 · 66 kbps" :disabled="himdAccessMode !== 'direct'"></setting-option>
              </div>
              <p class="settings-note">Hi-SP and Hi-LP use Platinum-ATRAC.</p>
              <p v-if="himdAccessMode !== 'direct'" class="settings-note">For all six formats, select Direct USB in <button class="text-cyan-300 underline bg-transparent p-0" @click="settingsTabIndex = 0">Device settings</button>.</p>
            </template>

            <template v-if="(settingsTabIndex === 1 && conversionMode !== 'LP2 105') || settingsTabIndex === 2">
              <h3 class="settings-h">LP2 / LP4 encoder</h3>
              <div class="encoder-list">
                <setting-option v-for="option in lpEncoders" :key="option.value" v-model="atracEncoder" name="encoder"
                                :value="option.value" :label="option.label" :tag="option.tag" :hint="option.hint"></setting-option>
              </div>
              <p class="settings-note">Shared by MD and Hi-MD.</p>
            </template>
            <template v-if="settingsTabIndex === 1">
              <setting-option v-if="mode === 'md' && conversionMode === 'SP'" v-model="gaplessSpAlbum" type="checkbox" label="Gapless SP album" tag="Experimental" tag-variant="warn"
                hint="MZ-N910 only. Select at least two songs on a blank standard MD. Records once, then adds track marks. Use a spare disc and reinsert it if prompted."></setting-option>
              <setting-option v-if="['LP2', 'LP4'].includes(conversionMode)" v-model="gaplessSP" type="checkbox" label="Gapless LP2 / LP4" :disabled="!gaplessAvailable" :hint="gaplessHint"></setting-option>
            </template>

            <!-- Titles & downloads -->
            <template v-if="settingsTabIndex === 3">
              <h3 class="settings-h">Track titles</h3>
              <input v-model="titleFormat" class="settings-input" placeholder="%title% - %artist%">
              <p class="settings-note">Placeholders: <code>%title%</code> <code>%artist%</code> <code>%trackno%</code></p>
              <setting-option v-model="sonicStageNosStrip" type="checkbox" label="Strip SonicStage track numbers" hint="Turns file names like 001-Title into Title."></setting-option>

              <h3 class="settings-h">Downloads to computer</h3>
              <div class="flex items-center gap-3 mb-3">
                <code class="settings-path">{{ downloadDir }}</code>
                <button @click="chooseDownloadDir" class="settings-btn"><i class="fas fa-folder-open mr-2"></i>Choose</button>
              </div>
              <div class="settings-options">
                <setting-option v-model="downloadFormat" name="download-format" value="FLAC" label="FLAC" hint="Lossless compression."></setting-option>
                <setting-option v-model="downloadFormat" name="download-format" value="WAV" label="WAV" hint="Uncompressed audio."></setting-option>
                <setting-option v-model="downloadFormat" name="download-format" value="MP3" label="MP3" hint="256 kbps · Smaller files"></setting-option>
                <setting-option v-model="downloadFormat" name="download-format" value="RAW" label="Original format" hint="Keeps the recording without converting it."></setting-option>
              </div>
              <setting-option v-model="useSonicStageNos" type="checkbox" label="Number downloaded files" hint="Saves files SonicStage-style, e.g. 001-Title."></setting-option>
              <setting-option v-model="openAfterDownload" type="checkbox" label="Show downloads when they finish" hint="Opens the folder with the downloaded file selected."></setting-option>
              <p class="settings-note">Downloading works with the MZ-RH1 and Hi-MD recorders. For other supported Sony and Aiwa models, see “Download from other recorders” in Experiments.</p>
            </template>

            <!-- Sources: accounts for places music comes from (src/renderer/sources) -->
            <template v-if="settingsTabIndex === 4">
              <setting-option v-model="cdLookup" type="checkbox" label="Look up audio CDs on MusicBrainz" hint="Fills in the album, artist, track titles and cover. Sends MusicBrainz the disc's track layout, nothing else."></setting-option>

              <h3 class="settings-h">Plex</h3>
              <div class="flex items-center gap-3 px-3 py-2.5 border" :class="plex.signedIn ? 'border-cyan-500/50 bg-cyan-500/[0.07]' : 'border-slate-800 bg-slate-900/40'">
                <i class="fas fa-server text-cyan-500"></i>
                <div class="flex-1 min-w-0">
                  <p class="m-0 text-[12px] font-bold text-slate-200">{{ plex.signedIn ? 'Signed in' + (plex.user ? ' as ' + plex.user.name : '') : 'Not signed in' }}</p>
                  <p class="m-0 text-[11px] text-slate-500 leading-snug">
                    {{ plex.waiting ? 'Finish signing in in your browser, then come back here.' : 'Browse your Plex music libraries and send the original files (FLAC, MP3…) to a disc. You sign in on plex.tv; the app never sees your password.' }}
                  </p>
                  <p v-if="plex.error" class="m-0 mt-1 text-[11px] text-red-400">{{ plex.error }}</p>
                </div>
                <button v-if="!plex.signedIn" @click="plexSignIn" :disabled="plex.waiting" class="settings-btn shrink-0 disabled:opacity-40">
                  <i class="fas mr-2" :class="plex.waiting ? 'fa-circle-notch fa-spin' : 'fa-sign-in-alt'"></i>{{ plex.waiting ? 'Waiting…' : 'Sign in' }}
                </button>
                <button v-else @click="plexSignOut" class="settings-btn shrink-0"><i class="fas fa-sign-out-alt mr-2"></i>Sign out</button>
              </div>
              <p class="settings-note">On a server someone shared with you, the owner can turn off downloads; those tracks can't be copied.</p>
            </template>

            <!-- Help -->
            <template v-if="settingsTabIndex === 5">
              <h3 class="settings-h">Updates</h3>
              <div class="flex items-center gap-3 mb-4">
                <span class="text-[12px] text-slate-200">Version {{ appVersion }}</span>
                <span class="text-[11px]" :class="update.state === 'error' ? 'text-red-400' : 'text-slate-500'">{{ updateStatusText }}</span>
                <button v-if="update.state === 'available'" @click="downloadUpdate" class="settings-btn settings-btn-primary ml-auto">Update</button>
                <button v-if="update.state === 'manual'" @click="openReleases" class="settings-btn settings-btn-primary ml-auto"><i class="fas fa-external-link-alt mr-2"></i>Download</button>
                <button v-if="update.state === 'ready'" @click="installUpdate" :disabled="restartBlocked" class="settings-btn settings-btn-primary ml-auto disabled:opacity-40">Restart &amp; Update</button>
                <button v-else @click="checkForUpdates" :disabled="['checking', 'downloading', 'restarting'].includes(update.state)" class="settings-btn ml-auto disabled:opacity-30">
                  <i class="fas fa-sync-alt mr-2" :class="{ 'animate-spin': update.state === 'checking' }"></i>Check now
                </button>
              </div>
              <p v-if="update.state === 'available' || (update.state === 'ready' && update.linuxFormat)" class="settings-note">{{ updateHint }}</p>
              <setting-option v-model="autoUpdate" type="checkbox" label="Check for updates automatically"
                              hint="Check at launch and every six hours. You decide whether to download each update."></setting-option>

              <div class="flex items-center justify-between mt-7 mb-2.5">
                <h3 class="settings-h !m-0">Connected USB devices</h3>
                <label class="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
                  <input type="checkbox" v-model="usbCompatibleOnly" class="accent-cyan-400"> Show only compatible
                </label>
              </div>
              <table class="w-full text-[11px] mb-3">
                <thead>
                  <tr class="text-left text-cyan-700 uppercase tracking-wider text-[9px]">
                    <th class="py-1.5 font-black">Device</th><th class="font-black">Manufacturer</th><th class="font-black">VID:PID</th><th class="font-black">Type</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(device, i) in visibleDevices" :key="'usb-' + i" class="border-t border-slate-800" :class="device.mdType ? 'text-cyan-300' : 'text-slate-400'">
                    <td class="py-1.5">{{ device.deviceName || '—' }}</td>
                    <td>{{ device.manufacturer || '—' }}</td>
                    <td class="tabular-nums">{{ hex4(device.vendorId) }}:{{ hex4(device.productId) }}</td>
                    <td>{{ device.mdType || '' }}</td>
                  </tr>
                  <tr v-if="visibleDevices.length === 0"><td colspan="4" class="py-2 text-slate-600">{{ usbCompatibleOnly && devices.length ? 'No MiniDisc devices connected' : 'No USB devices found' }}</td></tr>
                </tbody>
              </table>
              <div class="flex gap-3">
                <button @click="findUSBDevices" class="settings-btn"><i class="fas fa-sync-alt mr-2"></i>Refresh</button>
                <button @click="showDebugConsole" class="settings-btn"><i class="fas fa-terminal mr-2"></i>Debug window</button>
              </div>
            </template>

            <!-- Experiments -->
            <template v-if="settingsTabIndex === 7">
              <p class="settings-note mt-0 mb-1">Newer or less tested features. They may change or go away.</p>

              <h3 class="settings-h">MiniDisc recorders</h3>
              <setting-option v-model="fasterSp" type="checkbox" label="Faster SP transfers" :disabled="conversionMode !== 'SP'"
                              :hint="conversionMode === 'SP' ? 'On Type-S recorders (e.g. MZ-N510, N710, N10) a temporary patch to the recorder\'s memory speeds up SP uploads; it\'s removed after each transfer. Other recorders transfer as usual.' : 'Only for SP transfers (Settings > MD).'"></setting-option>
              <div v-if="settingsNotice && settingsNotice.kind === 'download'" class="settings-callout">
                The {{ settingsNotice.recorder || 'connected recorder' }} can't send tracks back the usual way. Turn on
                <b>Download from other recorders</b> to download from it.
              </div>
              <setting-option v-model="factoryDownload" type="checkbox" label="Download from other recorders"
                              :highlight="!!settingsNotice && settingsNotice.kind === 'download'"
                              hint="Reads tracks from Sony and Aiwa portables that can't normally send them (the MZ-RH1 always can), using the recorder's service mode. Slower; works with Type-R, Type-S and Hi-MD chips. Use at your own risk."></setting-option>

              <h3 class="settings-h">WLED lights</h3>
              <setting-option v-model="wled.wledEnabled" type="checkbox" label="Show transfers on WLED lights"
                              hint="A progress bar along the strip while sending, a green flash when it's done and red if something goes wrong."></setting-option>
              <template v-if="wled.wledEnabled">
                <div class="flex items-center gap-2 mt-3">
                  <input v-model.trim="wled.wledAddress" class="settings-input flex-1" placeholder="IP address or name, e.g. 192.168.1.50 or wled-strip.local">
                  <button @click="findWled" :disabled="wledFinding" class="settings-btn shrink-0 disabled:opacity-40">
                    <i class="fas mr-2" :class="wledFinding ? 'fa-circle-notch fa-spin' : 'fa-search'"></i>Find on network
                  </button>
                  <button @click="testWled" :disabled="!wled.wledAddress" class="settings-btn shrink-0 disabled:opacity-40"><i class="fas fa-lightbulb mr-2"></i>Test</button>
                </div>
                <p v-if="wledStatus" class="settings-note">{{ wledStatus }}</p>
                <div v-if="wledFound.length" class="mt-2 border border-slate-800">
                  <button v-for="device in wledFound" :key="device.ip" @click="wled.wledAddress = device.address; wledStatus = 'Using ' + device.name"
                          class="w-full flex items-center justify-between px-3 py-2 text-left text-[11px] border-b border-slate-800 last:border-b-0 hover:bg-cyan-500/10"
                          :class="wled.wledAddress === device.address ? 'text-white' : 'text-slate-300'">
                    <span><i class="fas fa-lightbulb mr-2 text-cyan-500"></i>{{ device.name }}</span>
                    <span class="text-slate-500 tabular-nums">{{ device.address }}</span>
                  </button>
                </div>

                <div class="grid grid-cols-3 gap-4 mt-5">
                  <label class="text-[11px] text-slate-400">Brightness
                    <input type="range" min="10" max="255" v-model.number="wled.wledBrightness" class="w-full mt-2 accent-cyan-400">
                  </label>
                  <label class="text-[11px] text-slate-400">Segment
                    <input type="number" min="0" max="31" v-model.number="wled.wledSegment" class="settings-input mt-1">
                  </label>
                  <label class="text-[11px] text-slate-400">Progress colour
                    <input type="color" v-model="wled.wledColour" class="block w-full h-9 mt-1 bg-transparent border border-slate-700 cursor-pointer">
                  </label>
                </div>
                <setting-option v-model="wled.wledShowProgress" type="checkbox" label="Progress bar while transferring" hint="Uses WLED's Percent effect across the whole batch."></setting-option>
                <setting-option v-model="wled.wledFlashDone" type="checkbox" label="Flash green when done"></setting-option>
                <setting-option v-model="wled.wledShowErrors" type="checkbox" label="Show red if a transfer fails"></setting-option>
                <setting-option v-model="wled.wledRestore" type="checkbox" label="Put the lights back afterwards" hint="Restores whatever the lights were showing before (or their preset)."></setting-option>
              </template>
            </template>

            <!-- Credits -->
            <template v-if="settingsTabIndex === 6">
              <div class="flex items-center gap-4 p-4 border border-cyan-500/20 bg-cyan-500/[0.04]">
                <div class="flex-1 min-w-0">
                  <p class="m-0 text-[13px] text-white"><span class="font-bold">Platinum-MD</span> <span class="text-slate-400">by</span> <span class="font-bold">Gavin Benda</span></p>
                  <p class="m-0 mt-1 text-[11px] text-slate-500">Version {{ appVersion }}. Made for people who still love MiniDisc.</p>
                </div>
                <button @click="openExternalLink('https://gavinbenda.com.au')" class="settings-btn"><i class="fas fa-globe mr-2"></i>gavinbenda.com.au</button>
                <button @click="openExternalLink('https://github.com/gavinbenda/platinum-md')" class="settings-btn"><i class="fab fa-github mr-2"></i>GitHub</button>
              </div>
              <p class="settings-note mt-4 mb-1">Built on the work of these projects and their authors. Thank you.</p>
              <template v-for="group in credits">
                <h3 :key="group.heading" class="settings-h">{{ group.heading }}</h3>
                <div v-for="item in group.items" :key="item.name" class="flex items-baseline gap-4 py-2 border-b border-slate-800/70">
                  <div class="flex-1 min-w-0">
                    <a href="#" @click.prevent="openExternalLink(item.url)" class="text-[12px] font-bold text-cyan-300 hover:text-white">{{ item.name }}</a>
                    <span class="text-[11px] text-slate-400"> by {{ item.by }}</span>
                    <p class="m-0 mt-0.5 text-[11px] text-slate-500">{{ item.what }}</p>
                  </div>
                  <span class="shrink-0 text-[9px] font-black tracking-wider uppercase text-slate-500 border border-slate-700 px-1.5 py-0.5">{{ item.license }}</span>
                </div>
              </template>
              <p class="settings-note mt-6">Platinum-MD's own code is MIT licensed. Because it includes the GPL-2.0 libraries above, released builds as a whole are distributed under the GPL-2.0; the full source is on GitHub.</p>
            </template>
          </div>

          <footer class="px-8 py-4 border-t border-cyan-500/10 flex items-center justify-between bg-black/40">
            <span class="text-[11px] text-slate-400">Changes are saved automatically.</span>
            <button @click="closeSettings" class="settings-btn settings-btn-primary px-8">Done</button>
          </footer>
        </section>
      </div>
    </b-modal>
  </div>
</template>

<script>
  import bus from '@/bus'
  import { device } from '@/device'
  import { savedLpEncoder, supportsGaplessLp } from '@/gapless'
  import DirectoryListing from './LandingPage/DirectoryListing'
  import NetMdListing from './LandingPage/NetMdListing'
  import ControlBar from './LandingPage/ControlBar'
  import ConnectionStrip from './LandingPage/ConnectionStrip'
  import ModeLogo from './LandingPage/ModeLogo'
  import SettingOption from './LandingPage/SettingOption'
  import HistoryPanel from './LandingPage/HistoryPanel'
  import DiscLockedModal from './LandingPage/DiscLockedModal'
  import { SOURCES } from '@/sources'
  import { createWled, WLED_DEFAULTS } from '@/wled'
  import path from 'path'
  import os from 'os'
  import { identifyDevice, vendorName, needsServiceModeDownload, fasterSpCandidate } from '@/deviceIDs'
  import { shell, ipcRenderer } from 'electron'
  import usbDetect from '@/usb-device-monitor'
  const remote = require('@electron/remote')
  const homedir = require('os').homedir()
  const Store = require('electron-store')
  const store = new Store()
  const fixPath = require('fix-path')
  export default {
    name: 'landing-page',
    components: { DirectoryListing, NetMdListing, ControlBar, ConnectionStrip, ModeLogo, SettingOption, HistoryPanel, DiscLockedModal },
    data () {
      return {
        isBusy: false,
        isTransferring: false,
        transferProgress: 0,
        transferStatus: 'Idle',
        // The current batch of transfers ({ index, total }), for the batch bar
        batch: null,
        // What the progress shows: eased towards the real values (see easeProgress)
        shown: { track: 0, overall: 0 },
        glitchText: '00',
        transferError: '',
        conversionMode: 'SP',
        atracEncoder: 'atrac-encoder',
        lpEncoders: [
          { value: 'atrac-encoder', label: 'Platinum-ATRAC', tag: 'Default', hint: 'Sony-compatible · Gapless on NetMD' },
          { value: 'kai-h', label: 'Kai’s ATRAC3', hint: 'By Kai Howells · Gapless on NetMD' },
          { value: 'atracdenc', label: 'atracdenc', hint: 'Separate tracks · No gapless playback' }
        ],
        gaplessSpAlbum: false,
        gaplessSP: false,
        himdUploadFormat: 'MP3',
        himdAccessMode: 'filesystem',
        titleFormat: '%title% - %artist%',
        sonicStageNosStrip: true,
        useSonicStageNos: true,
        rh1: false,
        mode: 'md',
        mdEngine: 'netmd-js',
        downloadFormat: 'WAV',
        downloadDir: homedir + '/pmd-music/',
        himdPath: '/Volumes/NO NAME/',
        progress: 'Idle',
        progressPercent: 100,
        modeOptions: [
          { text: 'MD', value: 'md' },
          { text: 'Hi-MD', value: 'himd' }
        ],
        conversionModeOptions: [
          { text: 'SP', value: 'SP' },
          { text: 'SP Mono', value: 'SP Mono' },
          { text: 'LP2', value: 'LP2' },
          { text: 'LP2 105', value: 'LP2 105' },
          { text: 'LP4', value: 'LP4' }
        ],
        himdUploadFormatOptions: [
          { text: 'MP3', value: 'MP3' },
          { text: 'Hi-SP', value: 'Hi-SP' },
          { text: 'Hi-LP', value: 'Hi-LP' },
          { text: 'PCM', value: 'PCM' },
          { text: 'LP2', value: 'LP2' },
          { text: 'LP4', value: 'LP4' }
        ],
        showOverlay: false,
        devices: [],
        fields: [
          { key: 'deviceAddress', sortable: true },
          { key: 'manufacturer', sortable: true },
          { key: 'deviceName', sortable: true },
          { key: 'vendorId', sortable: true },
          { key: 'productId', sortable: true },
          { key: 'mdType', sortable: true }
        ],
        requiredPackages: [
          { name: 'brew', installed: '' },
          { name: 'libid3tag', installed: '' },
          { name: 'libtag', installed: '' },
          { name: 'glib', installed: '' },
          { name: 'libusb', installed: '' },
          { name: 'libusb-compat', installed: '' },
          { name: 'libgcrypt', installed: '' },
          { name: 'json-c', installed: '' }
        ],
        packageError: false,
        osPlatform: '',
        stripCorner: 'square',
        settingsTabIndex: 0,
        // Settings > Music sources: the Plex account (the token stays in the main process)
        plex: { signedIn: false, user: null, waiting: false, error: '' },
        // Why the settings were opened from elsewhere, shown on that tab
        settingsNotice: null,
        glitchInterval: null,
        deviceName: '',
        appVersion: require('../../../package.json').version,
        update: { state: 'idle' },
        dismissedVersion: null,
        autoUpdate: true,
        cdLookup: true,
        // Settings > Experiments > WLED (src/renderer/wled.js)
        wled: { ...WLED_DEFAULTS },
        wledFound: [],
        wledFinding: false,
        wledStatus: '',
        openAfterDownload: true,
        factoryDownload: false,
        fasterSp: false,
        modeMenuOpen: false,
        settingsTabs: [
          { label: 'Device', heading: 'Device connection', icon: 'fa-plug' },
          { label: 'MD', heading: 'MD transfers', icon: 'fa-compact-disc' },
          { label: 'Hi-MD', heading: 'Hi-MD transfers', icon: 'fa-hdd' },
          { label: 'Titles & files', icon: 'fa-font' },
          { label: 'Music sources', icon: 'fa-plug-circle-plus' },
          { label: 'Help & updates', icon: 'fa-life-ring' },
          { label: 'Credits', icon: 'fa-heart' },
          { label: 'Experiments', icon: 'fa-flask' }
        ],
        usbCompatibleOnly: true,
        // Settings > Credits. MiniDisc libraries first, then audio, then the rest.
        credits: [
          {
            heading: 'MiniDisc',
            items: [
              { name: 'netmd-js', by: 'Stefano Brilli (cybercase) and asivery', what: 'Talks to NetMD recorders over USB: reading discs, titles, sending and receiving tracks.', license: 'GPL-2.0', url: 'https://github.com/cybercase/netmd-js' },
              { name: 'himd-js', by: 'asivery', what: 'Reads and writes Hi-MD discs, including MP3, ATRAC and PCM uploads.', license: 'GPL-2.0', url: 'https://github.com/asivery/himd-js' },
              { name: 'node-mass-storage', by: 'asivery', what: 'Direct USB access to Hi-MD recorders.', license: 'GPL-2.0', url: 'https://github.com/asivery/node-mass-storage' },
              { name: 'nufatfs', by: 'asivery', what: 'The FAT filesystem used on Hi-MD discs.', license: 'GPL-2.0', url: 'https://github.com/asivery/nufatfs' },
              { name: 'netmd-exploits', by: 'asivery', what: 'Downloads from recorders that can\'t normally send tracks, through their service mode.', license: 'GPL-2.0', url: 'https://github.com/asivery/netmd-exploits' },
              { name: 'linux-minidisc', by: 'the linux-minidisc project', what: 'netmdcli, used by the optional Linux-Minidisc engine.', license: 'GPL-2.0', url: 'https://github.com/linux-minidisc/linux-minidisc' }
            ]
          },
          {
            heading: 'ATRAC encoding',
            items: [
              { name: 'atrac-encoder', by: 'Kai Howells (kai-h)', what: 'Optional LP2 and LP4 encoder with gapless support.', license: 'MIT', url: 'https://github.com/kai-h/atrac-encoder' },
              { name: 'atracdenc', by: 'Daniil Cherednik', what: 'The alternative LP2/LP4 encoder.', license: 'LGPL-2.1', url: 'https://github.com/dcherednik/atracdenc' }
            ]
          },
          {
            heading: 'Audio and CDs',
            items: [
              { name: 'FFmpeg', by: 'the FFmpeg developers', what: 'Decodes and converts audio files (with LAME for MP3).', license: 'LGPL-2.1', url: 'https://ffmpeg.org' },
              { name: 'music-metadata', by: 'Borewit', what: 'Reads tags and cover art from music files.', license: 'MIT', url: 'https://github.com/borewit/music-metadata' },
              { name: 'MusicBrainz and Cover Art Archive', by: 'the MetaBrainz Foundation and contributors', what: 'Album, artist, track titles and covers for audio CDs.', license: 'CC0', url: 'https://musicbrainz.org' },
              { name: 'Koffi', by: 'Niels Martignène', what: 'Reads audio CDs on Windows and Linux.', license: 'MIT', url: 'https://github.com/Koromix/koffi' },
              { name: 'Font Awesome', by: 'Fonticons', what: 'The icons used throughout the app.', license: 'CC BY 4.0', url: 'https://fontawesome.com' }
            ]
          }
        ]
      }
    },
    computed: {
      recorderStatus () {
        return device.state.status
      },
      // Hi-MD engines cannot drive playback; NetMD needs a connected deck
      canPlay () {
        return this.mode === 'md' && this.deviceName !== ''
      },
      sidebarItems () {
        return [
          { label: 'History', icon: 'fa-history', title: 'Devices, discs and transfers', action: () => this.$refs.history.open() },
          { label: 'Help', icon: 'fa-question-circle', title: 'Help and troubleshooting', action: () => this.showSettingsModal(5) },
          { label: 'Settings', icon: 'fa-sliders-h', title: 'Settings', action: () => this.showSettingsModal(0) }
        ]
      },
      // The header's transfer-mode menu: MD modes, or Hi-MD formats (all but
      // MP3 need Direct USB access)
      // LP streaming and the experimental recorder-side SP split are independent.
      gaplessAvailable () {
        return ['LP2', 'LP4'].includes(this.conversionMode) && supportsGaplessLp(this.atracEncoder)
      },
      gaplessHint () {
        if (this.conversionMode === 'SP') return 'Select LP2 or LP4 to enable this option.'
        if (this.gaplessAvailable) return 'Send the album in order in one batch to avoid gaps between tracks.'
        return 'Choose Platinum-ATRAC or Kai’s ATRAC3 above to enable gapless transfers.'
      },
      // The title being sent, without the "Transferring: " label
      transferTitle () {
        return this.transferStatus.replace(/^Transferring: /, '')
      },
      // The whole batch when there is one, otherwise this track
      overallProgress () {
        if (!this.batch) return this.transferProgress
        return ((this.batch.index + this.transferProgress / 100) / this.batch.total) * 100
      },
      // The connected recorder can't download normally but can through service mode
      serviceDownloadNeeded () {
        return needsServiceModeDownload(this.deviceName)
      },
      fasterSpCandidate () {
        return fasterSpCandidate(this.deviceName)
      },
      // The download folder with the home folder as ~
      shortDownloadDir () {
        const home = require('os').homedir()
        return this.downloadDir.startsWith(home) ? '~' + this.downloadDir.slice(home.length) : this.downloadDir
      },
      transferModeOptions () {
        if (this.mode === 'himd') {
          const direct = this.himdAccessMode === 'direct'
          return [
            { value: 'MP3', label: 'MP3', hint: 'MP3-capable units' },
            { value: 'Hi-SP', label: 'Hi-SP', hint: direct ? 'ATRAC3plus, 256 kbps' : 'Needs Direct USB', disabled: !direct },
            { value: 'Hi-LP', label: 'Hi-LP', hint: direct ? 'ATRAC3plus, 64 kbps' : 'Needs Direct USB', disabled: !direct },
            { value: 'LP2', label: 'LP2', hint: direct ? 'ATRAC3, 132 kbps' : 'Needs Direct USB', disabled: !direct },
            { value: 'LP4', label: 'LP4', hint: direct ? 'ATRAC3, 66 kbps' : 'Needs Direct USB', disabled: !direct },
            { value: 'PCM', label: 'PCM', hint: direct ? 'Uncompressed' : 'Needs Direct USB', disabled: !direct }
          ].map(option => ({ ...option, active: option.value === this.himdUploadFormat }))
        }
        return [
          { value: 'SP', label: 'SP', hint: 'Best quality' },
          { value: 'SP Mono', label: 'SP Mono', hint: 'Compatible units' },
          { value: 'LP2', label: 'LP2', hint: '132 kbps' },
          { value: 'LP2 105', label: 'LP2 · 105', hint: '105 kbps' },
          { value: 'LP4', label: 'LP4', hint: '4× playing time' }
        ].map(option => ({ ...option, active: option.value === this.conversionMode }))
      },
      visibleDevices () {
        return this.usbCompatibleOnly ? this.devices.filter(device => device.mdType) : this.devices
      },
      showUpdateNotice () {
        return this.dismissedVersion !== this.update.version && (['available', 'manual', 'ready'].includes(this.update.state) || this.linuxUpdateFailed)
      },
      linuxUpdateFailed () {
        return this.update.linuxFormat && this.update.version && this.update.state === 'error'
      },
      updateHint () {
        if (this.update.message) return this.update.message
        if (this.update.linuxFormat && ['available', 'ready'].includes(this.update.state)) {
          const prompt = this.update.state === 'available' ? 'Download and verify this update?' : 'Verified. Choose Restart & Update to install.'
          return this.update.linuxFormat === 'deb' ? prompt + ' Installation requires administrator approval.' : prompt
        }
        if (this.update.state === 'available') return 'Download this update? It will install when you quit or choose Restart & Update.'
        if (this.update.state === 'ready') return 'Restart now or install when you quit Platinum-MD.'
        return 'Download the installer from the release page.'
      },
      restartBlocked () {
        return this.isBusy || this.isTransferring || ['working', 'transferring', 'connecting'].includes(this.recorderStatus)
      },
      updateStatusText () {
        const { state, version, message } = this.update
        switch (state) {
          case 'checking': return 'Checking…'
          case 'none': return 'Up to date'
          case 'available':
          case 'manual': return message || `Version ${version} is available`
          case 'downloading': return `Downloading version ${version}…`
          case 'ready': return this.restartBlocked ? 'Ready after recorder activity finishes' : `Version ${version} is ready to install`
          case 'restarting': return 'Restarting…'
          case 'error': return this.update.linuxFormat && version ? message : 'Could not check: ' + (message || 'unknown error')
          case 'unavailable': return message || ''
          default: return ''
        }
      },
      playbackHint () {
        return this.mode === 'himd' ? 'Playback control is not available in Hi-MD mode' : 'Connect a NetMD device to use playback controls'
      }
    },
    created () {
      this.readConfig()
      this.plexStatus()
      this.osPlatform = os.platform()
    },
    mounted () {
      // macOS keeps rounded corners when zoomed. Windows 11 squares them
      // on maximise. Use the square path on Linux and older Windows.
      const mac = this.osPlatform === 'darwin'
      const win11 = this.osPlatform === 'win32' && Number(os.release().split('.')[2]) >= 22000
      if (mac || win11) {
        const win = remote.getCurrentWindow()
        const syncCorner = () => {
          const square = win.isFullScreen() || (win11 && win.isMaximized())
          this.stripCorner = square ? 'square' : mac ? 'round' : 'small'
        }
        const events = ['enter-full-screen', 'leave-full-screen']
        if (win11) events.push('maximize', 'unmaximize')
        syncCorner()
        events.forEach(event => win.on(event, syncCorner))
        this.$once('hook:beforeDestroy', () => {
          events.forEach(event => win.removeListener(event, syncCorner))
        })
      }
      // WLED lights follow transfers when switched on (Settings > Experiments)
      this.wledService = createWled(store, bus)
      // Close the transfer-mode menu on any click outside it
      this.onDocumentMousedown = event => {
        if (this.modeMenuOpen && this.$refs.modeMenu && !this.$refs.modeMenu.contains(event.target)) this.modeMenuOpen = false
      }
      document.addEventListener('mousedown', this.onDocumentMousedown)
      ipcRenderer.invoke('update-get-status').then(status => { this.update = status }).catch(() => {})
      ipcRenderer.on('update-status', (_event, status) => {
        this.update = status
      })
      bus.$on('transfer-start', ({ total }) => { this.batch = total > 1 ? { index: 0, total } : null })
      bus.$on('transfer-progress', ({ index, total }) => { if (total > 1) this.batch = { index, total } })
      bus.$on('netmd-status', (data) => {
        if ('deviceName' in data) {
          this.deviceName = data.deviceName || ''
          this.rh1 = ((data.deviceName === 'Sony MZ-RH1 MD') || (this.mode === 'himd'))
        }
        if ('progress' in data) {
          this.progress = data.progress
          if (data.progress) {
            this.transferStatus = String(data.progress)
            if (data.progress !== 'Idle') {
              this.isTransferring = true
              this.startGlitch()
            }
          }
        }
        if ('progressPercent' in data) {
          this.progressPercent = data.progressPercent
          this.transferProgress = parseInt(data.progressPercent) || 0
          if (this.transferProgress > 0 && !this.isTransferring) {
            this.isTransferring = true
            this.startGlitch()
          }
        }
        if ('error' in data) {
          this.transferError = data.error || ''
          this.transferStatus = 'Transfer failed'
          console.error('Transfer error:', data.error)
        }
        if ('isBusy' in data) {
          this.isBusy = data.isBusy
          if (data.isBusy) {
            this.isTransferring = true
            this.transferError = ''
            this.startGlitch()
          } else {
            this.isTransferring = false
            this.transferProgress = 0
            this.batch = null
            if (!this.transferError) {
              this.transferStatus = 'Idle'
            }
            this.stopGlitch()
          }
        }
      })
      // run a sanity check on first start
      fixPath()
      this.runTroubleshooter()
      bus.$on('show-troubleshooter', (data) => {
        this.showSettingsModal(5)
      })
      bus.$on('use-mounted-drive', () => {
        if (this.mode === 'himd') this.himdAccessMode = 'filesystem'
      })
      // The recorder is in the other mode (device/index.js): follow it
      bus.$on('device-mode', ({ mode }) => {
        if (mode && mode !== this.mode) this.mode = mode
      })
      // { tab: label, notice } from other panels, e.g. the Download button
      bus.$on('show-settings', ({ tab, notice = null } = {}) => {
        this.settingsNotice = notice
        this.showSettingsModal(Math.max(0, this.settingsTabs.findIndex(t => t.label === tab)))
      })
    },
    beforeDestroy () {
      document.removeEventListener('mousedown', this.onDocumentMousedown)
      this.stopGlitch()
    },
    methods: {
      runAction: function (action, trackNo = 0) {
        bus.$emit('track-action', { action, trackNo })
      },
      // Progress arrives in steps (one per block written to the recorder), so
      // the bars and numbers glide towards each new value rather than jump.
      // Going back (the next track starting) snaps at once.
      easeProgress: function () {
        if (this.easing) return
        const step = () => {
          let moving = false
          for (const [key, target] of [['track', this.transferProgress], ['overall', this.overallProgress]]) {
            const gap = target - this.shown[key]
            if (gap < 0 || gap < 0.05) {
              this.shown[key] = target
            } else {
              this.shown[key] += Math.max(gap * 0.08, 0.05)
              moving = true
            }
          }
          this.easing = moving ? requestAnimationFrame(step) : null
        }
        this.easing = requestAnimationFrame(step)
      },
      startGlitch: function () {
        if (this.glitchInterval) return
        this.glitchInterval = setInterval(() => {
          this.glitchText = Math.floor(Math.random() * 256).toString(16).toUpperCase().padStart(2, '0')
        }, 150)
      },
      stopGlitch: function () {
        if (this.glitchInterval) {
          clearInterval(this.glitchInterval)
          this.glitchInterval = null
        }
        this.glitchText = '00'
      },
      showSettingsModal: function (tabIndex = 0) {
        this.$refs['settings-modal'].show()
        this.settingsTabIndex = tabIndex
        this.findUSBDevices()
        this.runTroubleshooter()
      },
      saveSettings: function () {
        store.set('mode', this.mode)
        store.set('mdEngine', this.mdEngine)
        store.set('conversionMode', this.conversionMode)
        store.set('atracEncoder', this.atracEncoder)
        store.set('gaplessSpAlbum', this.gaplessSpAlbum)
        store.set('gaplessSP', this.gaplessSP)
        store.set('autoUpdate', this.autoUpdate)
        store.set('cdLookup', this.cdLookup)
        for (const [key, value] of Object.entries(this.wled)) store.set(key, value)
        store.set('openAfterDownload', this.openAfterDownload)
        store.set('factoryDownload', this.factoryDownload)
        store.set('fasterSp', this.fasterSp)
        // Filesystem access can only upload MP3; reset a stale format choice
        if (this.himdAccessMode !== 'direct' && this.himdUploadFormat !== 'MP3') {
          this.himdUploadFormat = 'MP3'
        }
        store.set('himdUploadFormat', this.himdUploadFormat)
        store.set('himdAccessMode', this.himdAccessMode)
        store.set('titleFormat', this.titleFormat)
        store.set('sonicStageNosStrip', this.sonicStageNosStrip)
        store.set('useSonicStageNos', this.useSonicStageNos)
        store.set('downloadFormat', this.downloadFormat)
        store.set('downloadDir', this.downloadDir)
        store.set('himdPath', this.himdPath)
        bus.$emit('config-update')
      },
      plexStatus: async function () {
        try {
          Object.assign(this.plex, await SOURCES.plex.status())
        } catch (error) {
          this.plex.error = error.message
        }
      },
      plexSignIn: async function () {
        this.plex.error = ''
        this.plex.waiting = true
        try {
          const user = await SOURCES.plex.signIn()
          Object.assign(this.plex, { signedIn: true, user })
          bus.$emit('plex-account')
        } catch (error) {
          this.plex.error = error.message
        } finally {
          this.plex.waiting = false
        }
      },
      plexSignOut: async function () {
        await SOURCES.plex.signOut().catch(() => {})
        Object.assign(this.plex, { signedIn: false, user: null })
        bus.$emit('plex-account')
      },
      readConfig: function () {
        this.atracEncoder = savedLpEncoder(store.get('atracEncoder', 'atrac-encoder'))
        this.gaplessSpAlbum = store.get('gaplessSpAlbum', false) === true
        this.gaplessSP = store.get('gaplessSP', false)
        this.autoUpdate = store.get('autoUpdate', true)
        this.cdLookup = store.get('cdLookup', true)
        for (const key of Object.keys(WLED_DEFAULTS)) this.wled[key] = store.get(key, WLED_DEFAULTS[key])
        this.openAfterDownload = store.get('openAfterDownload', true) !== false
        this.factoryDownload = store.get('factoryDownload', false) === true
        this.fasterSp = store.get('fasterSp', false) === true
        if (store.has('conversionMode')) {
          this.conversionMode = store.get('conversionMode')
        }
        if (store.has('titleFormat')) {
          this.titleFormat = store.get('titleFormat')
        }
        if (store.has('sonicStageNosStrip')) {
          this.sonicStageNosStrip = store.get('sonicStageNosStrip')
        }
        if (store.has('useSonicStageNos')) {
          this.useSonicStageNos = store.get('useSonicStageNos')
        }
        if (store.has('downloadFormat')) {
          this.downloadFormat = store.get('downloadFormat')
        }
        if (store.has('downloadDir')) {
          this.downloadDir = store.get('downloadDir')
        }
        if (store.has('mode')) {
          this.mode = store.get('mode')
        }
        if (store.has('mdEngine')) {
          this.mdEngine = store.get('mdEngine')
        }
        if (store.has('himdPath')) {
          this.himdPath = store.get('himdPath')
        }
        if (store.has('himdUploadFormat')) {
          this.himdUploadFormat = store.get('himdUploadFormat')
        }
        if (store.has('himdAccessMode')) {
          this.himdAccessMode = store.get('himdAccessMode')
        }
      },
      pickTransferMode: function (option) {
        if (option.disabled) return
        if (this.mode === 'himd') this.himdUploadFormat = option.value
        else this.conversionMode = option.value
        this.modeMenuOpen = false
      },
      findWled: async function () {
        this.wledFinding = true
        this.wledStatus = 'Looking for WLED devices on your network…'
        try {
          this.wledFound = await ipcRenderer.invoke('wled-discover')
          this.wledStatus = this.wledFound.length ? 'Pick one:' : 'None found. Check the lights are on the same network, or type the address.'
        } catch (error) {
          this.wledStatus = 'Could not search: ' + error.message
        } finally {
          this.wledFinding = false
        }
      },
      testWled: async function () {
        this.saveSettings()
        this.wledStatus = 'Testing…'
        try {
          const info = await ipcRenderer.invoke('wled-info', this.wled.wledAddress)
          await this.wledService.test()
          this.wledStatus = `Connected to ${info.name} (WLED ${info.version}${info.leds ? ', ' + info.leds + ' LEDs' : ''}).`
        } catch (error) {
          this.wledStatus = 'Could not reach it: ' + error.message
        }
      },
      checkForUpdates: function () {
        ipcRenderer.invoke('update-check').catch(() => {})
      },
      downloadUpdate: function () {
        this.dismissedVersion = null
        ipcRenderer.invoke('update-download', this.update.version).catch(error => {
          this.update = { state: 'error', message: error.message }
        })
      },
      installUpdate: function () {
        if (this.restartBlocked) return
        this.saveSettings()
        ipcRenderer.invoke('update-install').catch(error => { this.update.message = error.message })
      },
      openReleases: function () {
        ipcRenderer.invoke('update-open-releases')
      },
      showDebugConsole: function () {
        remote.getCurrentWindow().webContents.openDevTools()
      },
      chooseDownloadDir: async function () {
        const result = await remote.dialog.showOpenDialog({
          properties: ['openDirectory'],
          defaultPath: this.downloadDir
        })
        if (!result.canceled && result.filePaths.length > 0) {
          console.log('selected download directory:' + result.filePaths[0])
          store.set('downloadDir', result.filePaths[0] + path.sep)
          this.downloadDir = store.get('downloadDir')
        }
      },
      chooseHiMDPath: async function () {
        const result = await remote.dialog.showOpenDialog({
          properties: ['openDirectory'],
          defaultPath: this.himdPath
        })
        if (!result.canceled && result.filePaths.length > 0) {
          console.log('selected HiMD path:' + result.filePaths[0])
          store.set('himdPath', result.filePaths[0] + path.sep)
          this.himdPath = store.get('himdPath')
        }
      },
      findUSBDevices: async function () {
        this.devices = []
        this.showOverlay = true
        usbDetect.startMonitoring()
        const device = await usbDetect.find(function (err, device) {
          if (err) {
            console.log(err)
            throw err
          }
          return device
        })
        if (device.length) {
          this.devices = device
        }
        for (const device of this.devices) {
          const known = identifyDevice(device.vendorId, device.productId)
          device.manufacturer = (known && known.name.split(' ')[0]) || vendorName(device.vendorId) || ''
          if (known) {
            device.mdType = known.mode === 'himd' ? 'HiMD' : 'MD'
            device.deviceName = known.name
          }
        }
        this.showOverlay = false
      },
      hex4: function (id) {
        return Number(id).toString(16).toUpperCase().padStart(4, '0')
      },
      closeSettings: function () {
        this.$refs['settings-modal'].hide()
      },
      runTroubleshooter: function () {
        // Only the legacy linux-minidisc engine needs Homebrew libraries; the
        // default netmd-js engine and the WASM encoders need nothing installed.
        if (this.mdEngine !== 'linux-minidisc') {
          this.packageError = false
          bus.$emit('package-error', false)
          return
        }
        if (os.platform() === 'darwin') {
          let depCheck
          this.packageError = false
          bus.$emit('package-error', false)
          for (const dependancy of this.requiredPackages) {
            console.log('Checking: ' + dependancy.name)
            if (dependancy.name === 'brew') {
              depCheck = require('child_process').exec('which brew')
              depCheck.stdout.on('data', data => {
                if (data.toString() === '' || data.toString().includes('brew not found')) {
                  console.log('Did not find: ' + dependancy.name)
                  dependancy.installed = '!! Not Found'
                  this.packageError = true
                  bus.$emit('package-error', true)
                } else {
                  dependancy.installed = 'Installed'
                }
              })
            } else {
              depCheck = require('child_process').exec('brew list ' + dependancy.name + ' | grep "No such keg"')
              depCheck.stderr.on('data', data => {
                console.log('stderr: ' + data.toString())
                dependancy.installed = '!! Not Found'
                this.packageError = true
                bus.$emit('package-error', true)
              })
              depCheck.on('exit', function () {
                if (dependancy.installed === '') {
                  dependancy.installed = 'Installed'
                }
              })
            }
          }
        }
        if (os.platform() === 'win32') {
          // TODO: check which USB driver is installed
        }
      },
      installPackages: function () {
        let command
        if (this.requiredPackages[0].installed === '!! Not Found') {
          command = [
            'osascript -e \'tell application "Terminal" to activate\'',
            /* eslint-disable-next-line */
            `-e 'tell application "Terminal" to do script "/bin/bash -c \\"$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\\" && brew install --force pkg-config qt5 mad libid3tag libtag glib libusb libusb-compat libgcrypt ffmpeg json-c"'`
          ].join(' ')
        } else {
          command = [
            'osascript -e \'tell application "Terminal" to activate\'',
            /* eslint-disable-next-line */
           `-e 'tell application "Terminal" to do script "brew install --force pkg-config qt5 mad libid3tag libtag glib libusb libusb-compat libgcrypt ffmpeg json-c"'`
          ].join(' ')
        }
        const child = require('child_process').exec(command, (error, stdout, stderr) => {
          if (error) {
            console.error(error)
            alert('Unable to open Terminal window, see dev console for error.')
          }
        })
        child.on('exit', (code) => console.log('Open terminal exit'))
      },
      openExternalLink: function (link) {
        shell.openExternal(link)
      }
    },
    watch: {
      transferProgress () { this.easeProgress() },
      overallProgress () { this.easeProgress() },
      mode: function () {
        this.saveSettings()
        bus.$emit('config-update')
      },
      conversionMode: function () {
        this.saveSettings()
        bus.$emit('config-update')
      },
      gaplessSpAlbum: function () {
        this.saveSettings()
      },
      gaplessSP: function () {
        this.saveSettings()
      },
      autoUpdate: function () {
        this.saveSettings()
      },
      cdLookup: function () {
        this.saveSettings()
      },
      wled: {
        deep: true,
        handler: function () { this.saveSettings() }
      },
      himdUploadFormat: function () {
        this.saveSettings()
      },
      openAfterDownload: function () {
        this.saveSettings()
      },
      // Changed from the transfer menu, so saved straight away
      atracEncoder: function () {
        this.saveSettings()
      },
      downloadFormat: function () {
        this.saveSettings()
      },
      useSonicStageNos: function () {
        this.saveSettings()
      },
      himdAccessMode: function () {
        this.saveSettings()
      },
      factoryDownload: function () {
        this.saveSettings()
      },
      fasterSp: function () {
        this.saveSettings()
      },
      mdEngine: function () {
        this.saveSettings()
        this.runTroubleshooter()
        bus.$emit('config-update')
      }
    }
  }
</script>
