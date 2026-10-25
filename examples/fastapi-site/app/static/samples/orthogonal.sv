# Orthogonal queues and stacks: switch the camera to "perspective" to see their
# slots and frames stand upright on the base box. capacity is optional.
layer services z=0 "Services"
layer data z=1 "Data"

service api "Orders API" @services
queue orders "orders" capacity=8 items=[o1, o2, o3] orthogonal @services
service worker "Order worker" long-running @services
stack frames "worker stack" items=[main, handle, persist] orthogonal @services
database db "Postgres" material=glass @data

api -> orders : publish
orders -> worker : consume
worker -> frames : push
worker -> db : write

layout engine=layered dir=down nodeGap=50 rankGap=80
advanced {
  lights { sun intensity=1.8; PointLight lamp at=frames z=140 color=#ffd27f intensity=2 }
  materials { MeshLambertMaterial default; PhysicalMaterial glass transmission=0.8 roughness=0.1 side=double }
  shadow
}
