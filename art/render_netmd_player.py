# Renders a slowly turning portable NetMD recorder as 3D line art, used as
# the disc panel's placeholder when no device is connected.
#   blender -b -P art/render_netmd_player.py -- <frames-dir> [size] [frames]
#   python3 art/make_turntable.py <frames-dir> src/renderer/assets/netmd-player.webp
#
# A generic late-90s portable recorder (not a specific model), drawn with
# Blender Freestyle: cyan lines on a transparent background. Like the
# MiniDisc icon, surfaces are holdouts so only edges appear.
# Units: 1 Blender unit = 10 mm.
import math
import os
import sys

import bmesh
import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT_DIR = argv[0] if argv else '/tmp/netmd-frames'
SIZE = int(argv[1]) if len(argv) > 1 else 360
FRAMES = int(argv[2]) if len(argv) > 2 else 96
LINE = (0.13, 0.83, 0.93)  # Tailwind cyan-400

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

holdout = bpy.data.materials.new('holdout')
holdout.use_nodes = True
nodes = holdout.node_tree.nodes
nodes.clear()
holdout.node_tree.links.new(nodes.new('ShaderNodeHoldout').outputs[0], nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])

body_col = bpy.data.collections.new('body')
inner_col = bpy.data.collections.new('inner')
scene.collection.children.link(body_col)
scene.collection.children.link(inner_col)

player = bpy.data.objects.new('player', None)
scene.collection.objects.link(player)


def finish(obj, collection):
    for existing in list(obj.users_collection):
        existing.objects.unlink(obj)
    collection.objects.link(obj)
    if not obj.data.materials:
        obj.data.materials.append(holdout)
    obj.parent = player
    return obj


def rounded_rect(cx, cy, w, h, r, segments=6):
    """Outline of a rounded rectangle, counter-clockwise."""
    pts = []
    corners = [(cx + w / 2 - r, cy - h / 2 + r, -90), (cx + w / 2 - r, cy + h / 2 - r, 0),
               (cx - w / 2 + r, cy + h / 2 - r, 90), (cx - w / 2 + r, cy - h / 2 + r, 180)]
    for ccx, ccy, start in corners:
        for i in range(segments + 1):
            a = math.radians(start + 90 * i / segments)
            pts.append((ccx + r * math.cos(a), ccy + r * math.sin(a)))
    return pts


def prism(name, outline, z0, z1, collection=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new((x, y, z0)) for x, y in outline])
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    verts = [v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=verts, vec=(0, 0, z1 - z0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return finish(obj, collection or body_col)


def box(name, center, size):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    return finish(obj, body_col)


def cylinder(name, center, radius, depth, rotation=(0, 0, 0), vertices=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=center, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    return finish(obj, body_col)


def flat_circle(name, center, radius, collection, vertices=96):
    bpy.ops.mesh.primitive_circle_add(vertices=vertices, radius=radius, fill_type='NGON', location=center)
    obj = bpy.context.active_object
    obj.name = name
    return finish(obj, collection)


# Body: 82 x 78 mm footprint, 16 mm thick: a lower deck and a slightly inset lid
W, D = 8.2, 7.8
deck_top = 0.9
lid_top = 1.6
prism('deck', rounded_rect(0, 0, W, D, 0.55), 0, deck_top)
prism('lid', rounded_rect(0, 0.05, W - 0.12, D - 0.22, 0.5), deck_top, lid_top)

# Round window in the lid with the disc visible inside it
window_c = (-0.35, 0.35)
flat_circle('window_outer', (window_c[0], window_c[1], lid_top + 0.002), 2.3, body_col)
flat_circle('window_inner', (window_c[0], window_c[1], lid_top + 0.004), 2.12, body_col)
flat_circle('disc', (window_c[0], window_c[1], lid_top - 0.3), 1.95, inner_col)
flat_circle('ring', (window_c[0], window_c[1], lid_top - 0.29), 0.95, inner_col)
flat_circle('hub', (window_c[0], window_c[1], lid_top - 0.28), 0.42, inner_col, vertices=48)

# Raised badge strip along the right of the lid
prism('badge', rounded_rect(3.0, 0.4, 1.1, 4.8, 0.25), lid_top, lid_top + 0.05)

# Front edge (-Y): LCD window and transport buttons on the deck
front = -D / 2
box('lcd', (-1.6, front - 0.02, 0.45), (3.2, 0.06, 0.42))
for i, x in enumerate((1.0, 1.75, 2.5)):
    box('button%d' % i, (x, front - 0.04, 0.45), (0.5, 0.1, 0.32))

# Right edge (+X): jog lever, headphone jack and USB port
right = W / 2
cylinder('jog', (right + 0.12, -1.6, 0.5), 0.32, 0.26, rotation=(0, math.radians(90), 0))
cylinder('jack', (right + 0.02, 0.6, 0.45), 0.16, 0.06, rotation=(0, math.radians(90), 0), vertices=24)
box('usb', (right + 0.02, 1.8, 0.45), (0.06, 0.75, 0.25))

# Left edge (-X): OPEN slider
box('open', (-W / 2 - 0.04, 1.2, 1.2), (0.1, 1.1, 0.28))

# Pose: lying flat, tilted towards the camera; the whole thing turns around Z
player.rotation_euler = (0, 0, 0)
player.location = (0, 0, -0.8)

cam_target = bpy.data.objects.new('target', None)
scene.collection.objects.link(cam_target)
bpy.ops.object.camera_add(location=(0, -20, 14))
cam = bpy.context.active_object
cam.data.lens = 70
track = cam.constraints.new('TRACK_TO')
track.target = cam_target
track.track_axis = 'TRACK_NEGATIVE_Z'
track.up_axis = 'UP_Y'
scene.camera = cam

# Freestyle
render = scene.render
render.use_freestyle = True
render.line_thickness_mode = 'ABSOLUTE'
view_layer = scene.view_layers[0]
view_layer.use_freestyle = True
freestyle = view_layer.freestyle_settings
freestyle.crease_angle = math.radians(140)
for existing in list(freestyle.linesets):
    freestyle.linesets.remove(existing)
scale = SIZE / 360


def line_set(name, collection, visibility, thickness, alpha):
    lineset = freestyle.linesets.new(name)
    lineset.select_by_visibility = True
    lineset.visibility = visibility
    lineset.select_by_edge_types = True
    lineset.select_silhouette = True
    lineset.select_border = True
    lineset.select_crease = True
    lineset.select_by_collection = True
    lineset.collection = collection
    style = lineset.linestyle
    style.color = LINE
    style.alpha = alpha
    style.thickness = thickness * scale
    style.caps = 'ROUND'
    return lineset


line_set('body', body_col, 'VISIBLE', 2.0, 1.0)
inner = line_set('inner', inner_col, 'RANGE', 1.4, 0.7)
inner.qi_start = 0
inner.qi_end = 3  # seen through the lid and its window rings, nothing more

render.engine = 'CYCLES'
scene.cycles.samples = 4
render.film_transparent = True
render.resolution_x = SIZE
render.resolution_y = SIZE
render.image_settings.file_format = 'PNG'
render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'

os.makedirs(OUT_DIR, exist_ok=True)
for frame in range(FRAMES):
    player.rotation_euler = (0, 0, math.radians(-30 + 360 * frame / FRAMES))
    render.filepath = os.path.join(OUT_DIR, 'frame_%03d.png' % frame)
    bpy.ops.render.render(write_still=True)
print('WROTE', FRAMES, 'frames to', OUT_DIR)
