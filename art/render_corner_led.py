# blender -b -P art/render_corner_led.py -- green red amber amber-dim
# Copy the WebP renders beside this script to src/renderer/assets/led/curved/.
import bpy as b, math as m, os,sys
from mathutils import Vector
from math import sin,cos,pi,sqrt
root=os.path.dirname(os.path.abspath(__file__))
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='CYCLES'
s.cycles.samples=24
s.cycles.use_denoising=True
s.cycles.max_bounces=7
s.cycles.transmission_bounces=5
s.render.resolution_x=s.render.resolution_y=256
s.render.resolution_percentage=100
s.render.film_transparent=True
s.render.image_settings.file_format='WEBP'
s.render.image_settings.quality=98
s.render.image_settings.color_mode='RGBA'
s.view_settings.view_transform='AgX'
s.view_settings.look='AgX - Medium High Contrast'
s.world=b.data.worlds.new('Studio')
s.world.color=(.025,.033,.048)
def mat(name,col,metal=0,rough=.3):
 a=b.data.materials.new(name);a.use_nodes=True
 p=a.node_tree.nodes.get('Principled BSDF')
 for k,v in [('Base Color',(*col,1)),('Metallic',metal),('Roughness',rough)]:p.inputs[k].default_value=v
 return a,p
rim,r=mat('Anodised titanium',(.12,.14,.17),.76,.37)
nt=rim.node_tree
noise=nt.nodes.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=215
bump=nt.nodes.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.21;bump.inputs['Distance'].default_value=.003
nt.links.new(noise.outputs[0],bump.inputs['Height']);nt.links.new(bump.outputs[0],r.inputs['Normal'])
black,_=mat('EPDM seal',(.006,.008,.013),.06,.4)
edge,_=mat('Diamond cut chamfer',(.28,.32,.38),.95,.19)
wall,w=mat('Reflector',(.24,.29,.32),.84,.21)
glass,g=mat('Tinted optical resin',(.5,1,.6),0,.115)
g.inputs['Transmission Weight'].default_value=.98
g.inputs['IOR'].default_value=1.49
g.inputs['Coat Weight'].default_value=.4
g.inputs['Coat Roughness'].default_value=.09
plate,p=mat('Light guide',(.005,.39,.055),.18,.32)
tree=plate.node_tree
def node(t,x,y):
 n=tree.nodes.new(t);n.location=(x,y);return n
uv=node('ShaderNodeTexCoord',-1100,-200)
dist=node('ShaderNodeVectorMath',-880,-250);dist.operation='DISTANCE';dist.inputs[1].default_value=(-1.35,1.31,.055)
tree.links.new(uv.outputs['Object'],dist.inputs[0])
ramp=node('ShaderNodeValToRGB',-660,-200)
cr=ramp.color_ramp;cr.interpolation='EASE'
cr.elements[0].position=.035;cr.elements[1].position=1
cr.elements.new(.39);cr.elements.new(.78)
tree.links.new(dist.outputs['Value'],ramp.inputs[0])
tree.links.new(ramp.outputs[0],p.inputs['Emission Color'])
def contour(t,z,r):
 # Offset the same circular window edge for every layer of the bezel.
 center=2.77
 radius=center-t
 # End the arc at the intersection with the inset 45 degree cut.
 half=m.acos((2*center-3.6+sqrt(2)*t)/(sqrt(2)*radius))
 out=[]
 for j in range(81):
  q=pi/4+half*(2*j/80-1)
  out.append((-center+radius*sin(q),center-radius*cos(q),z))
 return out
def mesh(name,vs,fs,mats,ids,smooth=False):
 me=b.data.meshes.new(name);me.from_pydata(vs,[],fs);me.update()
 ob=b.data.objects.new(name,me);s.collection.objects.link(ob)
 for a in mats:me.materials.append(a)
 for f,i in zip(me.polygons,ids):f.material_index=i;f.use_smooth=smooth
 return ob
def loft(name,rings,mats,cap=False,smooth=False):
 vs=[];fs=[];ids=[]
 for j,(t,z,r,i) in enumerate(rings):
  row=contour(t,z,r);n=len(row);vs.extend(row)
  if j:
   for k in range(n):
    a=(j-1)*n+k;d=(j-1)*n+(k+1)%n
    fs.append((a,d,d+n,a+n));ids.append(i)
 if cap:
  fs.extend([tuple(reversed(range(n))),tuple(range(len(vs)-n,len(vs)))]);ids.extend([0,0])
 return mesh(name,vs,fs,mats,ids,smooth)
lip,l=mat('Brushed steel bevel',(.28,.32,.38),.52,.31)
l.inputs['Emission Color'].default_value=(.042,.051,.064,1)
l.inputs['Emission Strength'].default_value=1.6
loft('01 | Cut bezel',[(-.19,-.16,.043,0),(-.185,-.04,.041,0),(-.17,.005,.04,1),(-.065,.054,.039,4),(-.045,.063,.036,2),(.033,.063,.035,1),(.056,.028,.032,0),(.109,.012,.031,0),(.124,.025,.03,3),(.146,.021,.028,3),(.15,-.06,.027,3)],[black,rim,edge,wall,lip])
loft('02 | Chamfered lens',[(.152,.032,.028,0),(.129,.04,.028,0),(.129,.088,.027,0),(.164,.12,.025,0),(.18,.126,.023,0),(.35,.132,.021,0),(.52,.14,.02,0)],[glass],True,False)
loft('03 | Diffuser',[(.132,-.04,.03,0),(.132,.005,.03,0)],[plate],True)
vs=[];fs=[]
for j in range(42):
 for i in range(42):
  u=.182+.082*(i+.5*(j%2));v=.182+.071*j
  if u+v>3.33 or (2.77-u)**2+(2.77-v)**2>2.59**2:continue
  a=len(vs)
  for k in range(6):
   q=(k+.5)*pi/3;vs.append((-u+.046*cos(q),v+.046*sin(q),.0052))
  vs.append((-u,v,.023))
  for k in range(6):fs.append((a+k,a+(k+1)%6,a+6))
prism,pr=mat('Microprisms',(.4,.9,.42),.18,.21)
pr.inputs['Transmission Weight'].default_value=.82
mesh('04 | Prismatic array',vs,fs,[prism],[0]*len(fs))
def light(name,loc,size,width,power,col):
 d=b.data.lights.new(name,'AREA');d.shape='RECTANGLE';d.size=size;d.size_y=width;d.energy=power;d.color=col
 o=b.data.objects.new(name,d);s.collection.objects.link(o);o.location=loc;o.rotation_euler=(Vector((-1,1,0))-o.location).to_track_quat('-Z','Y').to_euler()
light('Stripbox',(-4,5,4),5,1.4,135,(.85,.91,1))
light('Rim light',(4,1,2),.8,4,24,(.73,.82,1))
light('Bounce',(-1,-4,2),3,.3,7,(.97,.98,1))
cam=b.data.cameras.new('Orthographic');o=b.data.objects.new('Camera',cam);s.collection.objects.link(o);o.location=(-1.938,1.938,8);cam.type='ORTHO';cam.ortho_scale=4.285;s.camera=o
colors={'green':(.003,1,.37),'amber':(1,.425,.003),'red':(1,.008,.018)}
for key in sys.argv[sys.argv.index('--')+1:]:
 c=colors[key.split('-')[0]]
 for n,f in [(g,.35),(pr,.24),(p,.01)]:
  n.inputs['Base Color'].default_value=(*(f+(1-f)*a**.6 for a in c),1)
 for e,val,white in zip(cr.elements,[6,3.6,1.45,.55],[.068,.016,.002,0]):
  e.color=(*(val*(a+white) for a in c),1)
 p.inputs['Emission Strength'].default_value=(.28 if '-' in key else (.77 if key=='amber' else .9))
 s.render.filepath=os.path.join(root,key+'.webp')
 if key=="green":b.ops.wm.save_as_mainfile(filepath=os.path.join(root,'Corner LED.blend'))
 b.ops.render.render(write_still=True)
