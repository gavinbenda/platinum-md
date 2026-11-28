# Renders the MiniDisc line-art icon used in the app (src/renderer/assets/minidisc.png).
#   blender -b -P art/render_minidisc.py -- src/renderer/assets/minidisc.png 128 2.5
#   blender -b -P art/render_minidisc.py -- src/renderer/assets/minidisc-large.png 512
#   blender -b -P art/render_minidisc.py -- src/renderer/assets/minidisc-sidebar.png 192 2 0.35
# The optional third argument thickens lines for small icons, which would
# otherwise thin out to sub-pixel width. The fourth scales the pose: 1 is the
# three-quarter view, smaller is closer to straight on.
#
# A 3D model of a MiniDisc drawn as lines only (Blender Freestyle) on a
# transparent background. The disc rings inside show through the clear shell,
# which (with the cut corner and solid shutter) is what makes it a MiniDisc.
# Units: 1 Blender unit = 10 mm. A real MiniDisc shell is 68 x 72 x 5 mm.
import math
import sys

import bmesh
import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/minidisc.png'
SIZE = int(argv[1]) if len(argv) > 1 else 512
THICKEN = float(argv[2]) if len(argv) > 2 else 1.0
TILT = float(argv[3]) if len(argv) > 3 else 1.0
LINE = (0.13, 0.83, 0.93)  # Tailwind cyan-400, the app accent

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

W, H, T = 6.8, 7.2, 0.5
CHAMFER = 0.35
DISC = (-0.15, -0.1)  # the disc sits a little left of and below the middle

# Surfaces are holdouts: they hide what is behind them but render transparent,
# so only the Freestyle lines appear in the image.
holdout = bpy.data.materials.new('holdout')
holdout.use_nodes = True
nodes = holdout.node_tree.nodes
nodes.clear()
out = nodes.new('ShaderNodeOutputMaterial')
hold = nodes.new('ShaderNodeHoldout')
holdout.node_tree.links.new(hold.outputs[0], out.inputs['Surface'])

group = bpy.data.objects.new('minidisc', None)
scene.collection.objects.link(group)
parts = []

# The shell and the disc inside are drawn by separate line sets
shell_col = bpy.data.collections.new('shell')
disc_col = bpy.data.collections.new('disc')
scene.collection.children.link(shell_col)
scene.collection.children.link(disc_col)


def prism(name, outline, z0, z1):
    """Extrude a 2D outline (list of x,y) between z0 and z1."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bottom = [bm.verts.new((x, y, z0)) for x, y in outline]
    face = bm.faces.new(bottom)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    top = [v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=top, vec=(0, 0, z1 - z0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    shell_col.objects.link(obj)
    obj.data.materials.append(holdout)
    parts.append(obj)
    return obj


def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def disc_circle(name, radius, z, vertices=128):
    """A flat filled circle; Freestyle draws its border as a clean ring."""
    bpy.ops.mesh.primitive_circle_add(vertices=vertices, radius=radius, fill_type='NGON', location=(DISC[0], DISC[1], z))
    obj = bpy.context.active_object
    obj.name = name
    for collection in obj.users_collection:
        collection.objects.unlink(obj)
    disc_col.objects.link(obj)
    obj.data.materials.append(holdout)
    parts.append(obj)
    return obj


top = T / 2

# The front of a recordable MiniDisc (clear shell), matched to photos:
# shutter on the right-hand edge, insertion arrow top centre.
# Shell with the small cut at its top-left corner
x0, y0, x1, y1 = -W / 2, -H / 2, W / 2, H / 2
prism('shell', [(x0, y0), (x1, y0), (x1, y1), (x0 + CHAMFER, y1), (x0, y1 - CHAMFER)], -top, top)

# The disc, its clamping ring and the hub, seen through the clear shell.
# This is what makes it read as a MiniDisc rather than a floppy.
disc_circle('disc', 3.15, 0.0)
disc_circle('ring', 0.95, 0.01)
disc_circle('hub', 0.35, 0.02, vertices=64)

# Solid metal shutter on the right-hand edge, wrapping round it (no window)
prism('shutter', rect(1.15, -1.05, W / 2 + 0.03, 0.85), top, top + 0.05)

# The moulded insertion arrow at the top centre, pointing in (the logo is
# only printing, so it isn't drawn: as a block it read as a second shutter)
prism('arrow', [(-0.42, 2.95), (0.02, 2.95), (-0.2, 3.35)], top, top + 0.04)

for part in parts:
    part.parent = group

# Three-quarter pose so the thickness and edges read as 3D
group.rotation_euler = (math.radians(-36 * TILT), math.radians(20 * TILT), math.radians(-12 * TILT))

bpy.ops.object.camera_add(location=(0, -0.6, 34))
cam = bpy.context.active_object
cam.data.lens = 118
cam.rotation_euler = (math.radians(1), 0, 0)
scene.camera = cam

# Freestyle line sets
render = scene.render
render.use_freestyle = True
render.line_thickness_mode = 'ABSOLUTE'
view_layer = scene.view_layers[0]
view_layer.use_freestyle = True
freestyle = view_layer.freestyle_settings
freestyle.crease_angle = math.radians(140)
for existing in list(freestyle.linesets):
    freestyle.linesets.remove(existing)

scale = SIZE / 512 * THICKEN


def line_set(name, visibility, thickness, alpha, dashed=False):
    lineset = freestyle.linesets.new(name)
    lineset.select_by_visibility = True
    lineset.visibility = visibility
    lineset.select_by_edge_types = True
    lineset.select_silhouette = True
    lineset.select_border = True
    lineset.select_crease = True
    style = lineset.linestyle
    style.color = LINE
    style.alpha = alpha
    style.thickness = thickness * scale
    style.caps = 'ROUND'
    if dashed:
        style.use_dashed_line = True
        style.dash1 = max(2, int(7 * scale))
        style.gap1 = max(2, int(5 * scale))
    return lineset


shell_lines = line_set('shell', 'VISIBLE', 3.2, 1.0)
shell_lines.select_by_collection = True
shell_lines.collection = shell_col
# Disc rings show through the clear shell's top face (one occluder) but stay
# hidden behind the label and shutter, like a real translucent MiniDisc
disc_lines = line_set('disc', 'RANGE', 2.2, 0.75)
disc_lines.qi_start = 0
disc_lines.qi_end = 1
disc_lines.select_by_collection = True
disc_lines.collection = disc_col

render.engine = 'CYCLES'
scene.cycles.samples = 8
render.film_transparent = True
render.resolution_x = SIZE
render.resolution_y = SIZE
render.image_settings.file_format = 'PNG'
render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
render.filepath = OUT
bpy.ops.render.render(write_still=True)
print('WROTE', OUT)
