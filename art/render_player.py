# Renders a portable MiniDisc recorder as turning 3D line art (Blender Freestyle).
#   blender -b -P art/render_player.py -- <model> <frames-dir> [size] [frames]
#   python3 art/make_turntable.py <frames-dir> src/renderer/assets/player-<model>.webp
#
# Models, built from published dimensions and reference photos of their shape
# (no logos or printed text):
#   rh1  Sony MZ-RH1: flat slab, OLED capsule along the front edge, REC pod and
#        knurled jog wheel on the front-right corner, buttons along the front
#   nh1  Sony MZ-NH1: brushed slab with a long display window across the lid,
#        REC slider below it, darker side band with jog lever and buttons
# Units: 1 Blender unit = 10 mm. Lid faces +Z, the front edge faces -Y.
import math
import os
import sys

import bmesh
import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
MODEL = argv[0] if argv else 'rh1'
OUT_DIR = argv[1] if len(argv) > 1 else '/tmp/player-frames'
SIZE = int(argv[2]) if len(argv) > 2 else 480
FRAMES = int(argv[3]) if len(argv) > 3 else 120
LINE = (0.13, 0.83, 0.93)  # Tailwind cyan-400

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

holdout = bpy.data.materials.new('holdout')
holdout.use_nodes = True
nodes = holdout.node_tree.nodes
nodes.clear()
holdout.node_tree.links.new(nodes.new('ShaderNodeHoldout').outputs[0], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])

body_col = bpy.data.collections.new('body')
scene.collection.children.link(body_col)
# Fine details (what's shown on a display) get their own thin line weight
fine_col = bpy.data.collections.new('fine')
scene.collection.children.link(fine_col)
player = bpy.data.objects.new('player', None)
scene.collection.objects.link(player)


def finish(obj, collection=None):
    for existing in list(obj.users_collection):
        existing.objects.unlink(obj)
    (collection or body_col).objects.link(obj)
    if not obj.data.materials:
        obj.data.materials.append(holdout)
    obj.parent = player
    return obj


def rounded(cx, cy, w, h, r, segments=8):
    """Rounded-rectangle outline in 2D, counter-clockwise."""
    r = min(r, w / 2, h / 2)
    pts = []
    for ccx, ccy, start in ((cx + w / 2 - r, cy - h / 2 + r, -90), (cx + w / 2 - r, cy + h / 2 - r, 0),
                            (cx - w / 2 + r, cy + h / 2 - r, 90), (cx - w / 2 + r, cy - h / 2 + r, 180)):
        for i in range(segments + 1):
            a = math.radians(start + 90 * i / segments)
            pts.append((ccx + r * math.cos(a), ccy + r * math.sin(a)))
    return pts


def prism(name, outline, a0, a1, axis='z', fine=False, bevel=0.0):
    """Extrude a 2D outline along an axis. For axis 'z' the outline is (x, y),
    for 'y' it is (x, z), for 'x' it is (y, z)."""
    def place(u, v, w):
        return {'z': (u, v, w), 'y': (u, w, v), 'x': (w, u, v)}[axis]
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new(place(u, v, a0)) for u, v in outline])
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    verts = [v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=verts, vec=place(0, 0, a1 - a0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if bevel:
        soften(obj, bevel)
    return finish(obj, fine_col if fine else None)


def soften(obj, width):
    """Round over the hard edges. With enough segments no step reaches the
    crease angle, so a rounded edge draws only as a silhouette: a soft look."""
    mod = obj.modifiers.new('soften', 'BEVEL')
    mod.width = width
    mod.segments = 8
    mod.limit_method = 'ANGLE'
    mod.angle_limit = math.radians(40)
    for poly in obj.data.polygons:
        poly.use_smooth = True


def cylinder(name, center, radius, depth, axis='z', vertices=32, bevel=0.0):
    rotation = {'z': (0, 0, 0), 'x': (0, math.radians(90), 0), 'y': (math.radians(90), 0, 0)}[axis]
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=center, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    if bevel:
        soften(obj, bevel)
    return finish(obj)


def triangle(name, cx, cy, size, z0, z1):
    return prism(name, [(cx - size, cy + size * 0.6), (cx + size, cy + size * 0.6), (cx, cy - size * 0.6)], z0, z1)


def corners(x0, y0, x1, y1, radii, segments=8):
    """Rectangle outline with its own radius per corner: (front-left,
    front-right, back-right, back-left), counter-clockwise from front-left."""
    bl, br, tr, tl = radii
    pts = []
    for cx, cy, r, start in ((x0 + bl, y0 + bl, bl, 180), (x1 - br, y0 + br, br, 270),
                             (x1 - tr, y1 - tr, tr, 0), (x0 + tl, y1 - tl, tl, 90)):
        if r <= 0:
            pts.append((cx, cy))
            continue
        for i in range(segments + 1):
            a = math.radians(start + 90 * i / segments)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def build_rh1():
    # Reference: Sony Japan product photos. A soft, pillowy metal case (flat lid,
    # every edge rolled over) with crisp parts on it: the black band forming the front,
    # the oval REC pod at its right end and the silver REC LEVEL lever behind
    # it. Only what is actually visible is modelled.
    W, D, T = 8.4, 8.4, 1.47
    front, back = -D / 2, D / 2
    left, right = -W / 2, W / 2
    mid = T / 2
    band = 0.55

    # Metal case: rounded in plan, every edge softened
    prism('body', corners(left, front + band - 0.12, right, back, (0.5, 0.5, 0.55, 0.55)), 0, T, bevel=0.3)  # only the case is softened

    # Black front band: pill-shaped in section, rounded off at the left end
    prism('band', corners(left - 0.02, front, 2.6, front + band, (band / 2, 0, 0, band / 2)), 0.1, T - 0.08)
    cylinder('end_ring', (left - 0.04, front + band / 2, mid), 0.2, 0.08, axis='x', vertices=48)

    # REC pod: an oval housing at the band's right end, with the switch knob
    prism('rec_pod', rounded(3.35, mid, 1.7, T - 0.1, 0.64), front - 0.08, front + 0.75, axis='y')
    cylinder('rec_knob', (3.25, front - 0.11, mid), 0.32, 0.08, axis='y', vertices=48)

    # Silver REC LEVEL lever on the right side, just behind the pod
    cylinder('rec_level', (right + 0.06, front + 1.2, mid), 0.48, 0.85, axis='y', vertices=64)

    # Along the top front edge: DISPLAY/MENU, VOL -/+, the two silver keys
    # (CANCEL, pause) and T MARK
    top = T
    row = front + band + 0.22
    for i, x in enumerate((-3.2, -2.6, -2.0)):
        cylinder('btn%d' % i, (x, row, top - 0.01), 0.14, 0.06, vertices=32)
    prism('key1', rounded(-0.05, row + 0.05, 1.05, 0.4, 0.12), top - 0.03, top + 0.04)
    prism('key2', rounded(1.05, row + 0.05, 1.05, 0.4, 0.12), top - 0.03, top + 0.04)
    cylinder('tmark', (2.2, row, top - 0.01), 0.14, 0.06, vertices=32)


def build_nh1():
    W, D, T = 8.2, 7.6, 1.48
    top = T
    band = 0.55  # the darker side band wrapping the left edge
    # The brushed body stops where the band starts, so their seam is a real
    # edge (Freestyle doesn't draw where overlapping shapes intersect)
    prism('body', rounded(band / 2, 0, W - band, D, 0.3), 0, T)
    # The band: a softly rounded profile along the whole left edge
    prism('side_band', rounded(-W / 2 + band / 2 + 0.01, T / 2, band + 0.02, T, 0.34), -D / 2, D / 2, axis='y')

    # Long display window across the lid, in a stadium bezel
    prism('bezel', rounded(0.45, 0.55, 5.5, 0.95, 0.47), top, top + 0.05)
    prism('window', rounded(0.45, 0.55, 5.05, 0.56, 0.28), top + 0.05, top + 0.07)

    # Two small buttons and the REC slider below the display
    cylinder('cancel', (0.1, -0.55, top + 0.03), 0.19, 0.06, vertices=32)
    cylinder('pause', (0.8, -0.55, top + 0.03), 0.19, 0.06, vertices=32)
    prism('rec_slider', rounded(2.25, -0.55, 1.5, 0.42, 0.21), top, top + 0.04)
    prism('rec_knob', rounded(1.95, -0.55, 0.55, 0.24, 0.1), top + 0.04, top + 0.08)

    # Jog lever and MENU / GROUP / T MARK buttons on the side band
    left = -W / 2
    cylinder('jog', (left - 0.07, 0.6, 0.76), 0.3, 0.2, axis='x', vertices=32)
    for i, y in enumerate((-1.1, -1.85, -2.6)):
        prism('side_btn%d' % i, rounded(y, 0.76, 0.42, 0.22, 0.08), left - 0.09, left + 0.01, axis='x')

    # OPEN slider on the top edge
    back = D / 2
    prism('open', rounded(-1.5, 0.95, 1.6, 0.34, 0.14), back - 0.02, back + 0.08, axis='y')


{'rh1': build_rh1, 'nh1': build_nh1}[MODEL]()
player.location = (0, 0, -0.75)

target = bpy.data.objects.new('target', None)
scene.collection.objects.link(target)
# The RH1 is shot lower so its front edge (display, REC pod) isn't foreshortened
bpy.ops.object.camera_add(location=(0, -21, 9.5) if MODEL == 'rh1' else (0, -20, 14))
cam = bpy.context.active_object
cam.data.lens = {'rh1': 62}.get(MODEL, 70)  # the RH1's corner jog wheel needs more room
track = cam.constraints.new('TRACK_TO')
track.target = target
track.track_axis = 'TRACK_NEGATIVE_Z'
track.up_axis = 'UP_Y'
scene.camera = cam

render = scene.render
render.use_freestyle = True
render.line_thickness_mode = 'ABSOLUTE'
view_layer = scene.view_layers[0]
view_layer.use_freestyle = True
freestyle = view_layer.freestyle_settings
freestyle.crease_angle = math.radians(140)
for existing in list(freestyle.linesets):
    freestyle.linesets.remove(existing)


def line_set(name, silhouettes, thickness, alpha, collection=None):
    """Heavier outlines (silhouette, borders) and lighter detail creases."""
    lineset = freestyle.linesets.new(name)
    lineset.select_by_collection = True
    lineset.collection = collection or body_col
    lineset.select_by_visibility = True
    lineset.visibility = 'VISIBLE'
    lineset.select_by_edge_types = True
    lineset.select_silhouette = silhouettes
    lineset.select_border = silhouettes
    lineset.select_external_contour = silhouettes
    lineset.select_contour = silhouettes  # each part's outline where it overlaps another
    lineset.select_crease = not silhouettes
    style = lineset.linestyle
    style.color = LINE
    style.alpha = alpha
    style.thickness = thickness * SIZE / 360
    style.caps = 'ROUND'
    return lineset


line_set('detail', False, 1.3, 0.85)
line_set('outline', True, 2.4, 1.0)
screen = line_set('screen', True, 1.0, 0.8, fine_col)
screen.select_crease = True

render.engine = 'CYCLES'
scene.cycles.samples = 4
render.film_transparent = True
render.resolution_x = SIZE
render.resolution_y = SIZE
render.image_settings.file_format = 'PNG'
render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'

os.makedirs(OUT_DIR, exist_ok=True)
# Optional fixed angle for checking details: PREVIEW_ANGLE=<degrees>
if os.environ.get('PREVIEW_ANGLE'):
    player.rotation_euler = (0, 0, math.radians(float(os.environ['PREVIEW_ANGLE'])))
    render.filepath = os.path.join(OUT_DIR, 'preview.png')
    bpy.ops.render.render(write_still=True)
    sys.exit(0)
for frame in range(FRAMES):
    # A full turn that eases slightly while the front faces the camera
    t = frame / FRAMES
    angle = -30 + 360 * t - 22 * math.sin(2 * math.pi * t)
    player.rotation_euler = (0, 0, math.radians(angle))
    render.filepath = os.path.join(OUT_DIR, 'frame_%03d.png' % frame)
    bpy.ops.render.render(write_still=True)
print('WROTE', FRAMES, 'frames of', MODEL, 'to', OUT_DIR)
