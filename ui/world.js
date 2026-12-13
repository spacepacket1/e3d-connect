// SPDX-License-Identifier: AGPL-3.0-only
// Rotatable miniature supply-chain world for the signed-out landing page (canvas, no dependencies, no network). Illustrative sample only.
// Usage: const stop = window.startE3DWorld({ onRequest(text), onExample() }); call stop() when the landing page is removed.
window.startE3DWorld = function (opts) {
const options = opts || {};

const flows = {
  ideas: {color:'#c5b5ff', label:'Ideas and data'},
  money: {color:'#ffce82', label:'Money'},
  goods: {color:'#90e1bb', label:'Goods and services'},
  energy: {color:'#8fcaff', label:'Energy'}
};
const examples = {
  power: {
    title:'Backup power for cold storage',
    request:'I need backup power for a cold-storage facility.',
    nodes:[
      ['Cold-storage site','Business','B','The operator needs a system that keeps refrigeration running during an outage.'],
      ['Procurement agent','Agent','A','Acts for the operator. It can scout options and draft an introduction request within its permissions.'],
      ['Microgrid engineer','Person','P','Designs the system. Site load and runtime requirements need confirmation.'],
      ['Battery supplier','Supplier','S','Provides the quoted battery system and coordinates delivery. Lead time needs confirmation.'],
      ['Battery system','Product','▦','Stores energy and supplies backup power to refrigeration equipment.']
    ],
    routes:[
      ['ideas','Brief','The cold-storage site gives the procurement agent a brief.'],
      ['ideas','Find a specialist','The agent finds a microgrid engineer.'],
      ['ideas','System spec','The engineer shares the system spec with the supplier.'],
      ['goods','Delivery','The supplier delivers the battery system.'],
      ['energy','Backup power','The battery system powers the cold-storage site during an outage.'],
      ['money','Payment','The cold-storage site pays the supplier if it places an order.']
    ],
    summary:'An agent helps a cold-storage operator find a specialist and a supplier. The later steps show what could follow an introduction.'
  },
  customers: {
    title:'A first customer for an inspection tool',
    request:'I’m looking for a customer to try our visual inspection tool.',
    nodes:[
      ['Inspection startup','Business','B','Wants a first customer in food packaging.'],
      ['Discovery agent','Agent','A','Searches for businesses with inspection and quality-control needs.'],
      ['QA lead','Person','P','Evaluates the product against the line’s defect-detection requirements.'],
      ['Packaging plant','Business','B','Hosts the evaluation and can buy a license if it meets its needs.'],
      ['Inspection tool','Product','▦','Analyzes production images to flag defects.']
    ],
    routes:[
      ['ideas','Brief','The startup shares its target customer and intended use.'],
      ['ideas','Introduction','The agent identifies the QA lead and drafts an introduction.'],
      ['ideas','Trial criteria','The QA lead shares trial criteria with the plant.'],
      ['ideas','Sample images','The plant supplies approved sample images for evaluation.'],
      ['goods','Defect reports','The tool supplies inspection results to the startup team.'],
      ['money','License terms','The startup and plant discuss a license. Money would flow back to the startup if purchased.',true]
    ],
    summary:'A startup discovers a potential customer and defines a product evaluation with the team that would use it.'
  },
  pilot: {
    title:'A pilot for a fleet charging service',
    request:'Find a fleet operator to pilot our charging service.',
    nodes:[
      ['Charging startup','Business','B','Needs a test site for its fleet charging service.'],
      ['Partnership agent','Agent','A','Searches for interested fleets and gathers site requirements.'],
      ['Fleet manager','Person','P','Coordinates access and agrees on measures for the trial.'],
      ['Electric fleet','Business','B','Provides the depot and tests charging across a normal operating schedule.'],
      ['Charging service','Service','▦','Connects the fleet to depot charging infrastructure and schedules charging windows.']
    ],
    routes:[
      ['ideas','Pilot brief','The startup gives the agent requirements for a pilot partner.'],
      ['ideas','Introduction','The agent identifies a potential contact and drafts an introduction.'],
      ['ideas','Pilot plan','The fleet manager works with the operator to define the pilot.'],
      ['energy','Charging','The charging service delivers electricity to the fleet during the trial.',true],
      ['ideas','Usage data','The charging service reports pilot usage to the startup.'],
      ['money','Trial budget','The fleet may fund the trial if both parties agree.',true]
    ],
    summary:'The agent helps find a fleet partner. The trial can then test energy delivery, operations, and cost.'
  }
};
const worldCanvas=document.getElementById('world-canvas');
const stage=document.getElementById('world-stage');
const worldContext=worldCanvas.getContext('2d');
const worldLabels=document.getElementById('world-labels');
const orbitButton=document.getElementById('orbit');
const resetButton=document.getElementById('reset-view');
const leftButton=document.getElementById('turn-left');
const rightButton=document.getElementById('turn-right');
const worldMotion=matchMedia('(prefers-reduced-motion: reduce)');
const worldPositions=[[-3.15,-1.35],[-1.75,2.46],[.42,.42],[3.1,-1.3],[2.55,2.57]];
const markerHeights=[1.94,1.42,1.92,1.82,1.68];
const initialView={yaw:-.17,tilt:.59};
let view={...initialView}, worldWidth=0,worldHeight=0, running=!worldMotion.matches;
let worldKey='', faces=[], lastFrame=0, pointer=null, currentFilter='all', worldSelection=-1;
let frameRequest=0;
const shownNames={
  power:['Cold storage','Procurement agent','Engineer','Battery supplier','Battery system'],
  customers:['Startup','Discovery agent','QA specialist','Packaging plant','Inspection tool'],
  pilot:['Startup','Partnership agent','Fleet manager','Fleet depot','Charging service']
};

const palette={
  grass:'#477a71',grass2:'#4d8277',turf:'#578a78',soil:'#285455',basalt:'#20394b',shore:'#81a696',
  path:'#657d88',concrete:'#789395',dark:'#20344c',white:'#dbe8df',glass:'#51aac5',light:'#f6d294',
  brick:'#d3a168',steel:'#94bcca',green:'#76c0a2',blue:'#68afd6',orange:'#f2ad6d'
};
const blendCache=new Map();
function paint(hex,factor){
  const n=parseInt(hex.slice(1),16);
  return '#'+[n>>16&255,n>>8&255,n&255].map(x=>Math.min(255,Math.round(x*factor)).toString(16).padStart(2,'0')).join('');
}
function tint(color,factor){
  const step=Math.round(factor*30)/30,k=color+':'+step;
  if(!blendCache.has(k))blendCache.set(k,paint(color,step));
  return blendCache.get(k);
}
function plus(a,b){return a.map((v,i)=>v+b[i]);}
function minus(a,b){return a.map((v,i)=>v-b[i]);}
function dot(a,b){return a.reduce((s,v,i)=>s+v*b[i],0);}
function cross([a,b,c],[d,e,f]){return [b*f-c*e,c*d-a*f,a*e-b*d];}
function length(a){return Math.hypot(...a);}
function normal(a){return a.map(v=>v/(length(a)||1));}
function center(points){return [0,1,2].map(i=>points.reduce((s,p)=>s+p[i],0)/points.length);}
function rotated(a,r){const c=Math.cos(r),s=Math.sin(r);return [a[0]*c-a[2]*s,a[1],a[0]*s+a[2]*c];}
function polygon(points,color,inside=null,bias=0,twoSided=false){
  let n=normal(cross(minus(points[1],points[0]),minus(points[2],points[0])));
  const at=center(points);
  if(inside&&dot(n,minus(at,inside))<0){points.reverse();n=n.map(x=>-x);}
  faces.push({points,color,n,at,bias,twoSided});
}
function model(x,y,z,angle=0){
  const origin=[x,y,z];
  const local=point=>plus(rotated(point,angle),origin);
  return {
    box(x,y,z,w,h,d,color,a=0){
      const c=[x,y+h/2,z], coords=[];
      for(const yy of [-h/2,h/2])for(const zz of [-d/2,d/2])for(const xx of [-w/2,w/2]){
        coords.push(local(plus(rotated([xx,yy,zz],a),c)));
      }
      for(const idx of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]]){
        polygon(idx.map(i=>coords[i]),color,local(c));
      }
    },
    cylinder(x,y,z,r,h,color,sides=12,topRadius=r){
      const b=[],t=[],c=local([x,y+h/2,z]);
      for(let i=0;i<sides;i++){
        const a=i*2*Math.PI/sides;
        b.push(local([x+r*Math.cos(a),y,z+r*Math.sin(a)]));
        t.push(local([x+topRadius*Math.cos(a),y+h,z+topRadius*Math.sin(a)]));
      }
      for(let i=0;i<sides;i++){const j=(i+1)%sides;polygon([b[i],b[j],t[j],t[i]],color,c);}
      polygon(t,color,c); if(y>.01)polygon(b,color,c);
    },
    ball(x,y,z,rx,ry,rz,color,sides=12,bands=7){
      const rings=[],c=local([x,y,z]);
      for(let j=1;j<bands;j++){
        const theta=j*Math.PI/bands,row=[];
        for(let i=0;i<sides;i++){
          const a=i*2*Math.PI/sides;
          row.push(local([x+rx*Math.cos(a)*Math.sin(theta),y+ry*Math.cos(theta),z+rz*Math.sin(a)*Math.sin(theta)]));
        }
        rings.push(row);
      }
      for(let i=0;i<sides;i++){
        const k=(i+1)%sides;
        polygon([local([x,y+ry,z]),rings[0][i],rings[0][k]],color,c);
        for(let j=0;j<rings.length-1;j++)polygon([rings[j][i],rings[j][k],rings[j+1][k],rings[j+1][i]],color,c);
        const last=rings[rings.length-1];
        polygon([last[i],last[k],local([x,y-ry,z])],color,c);
      }
    },
    poly(points,color){polygon(points.map(local),color,null,0,true);},
    bar(a,b,r,color){
      const diff=minus(b,a),axis=normal(diff);
      const ref=Math.abs(axis[1])>.9?[1,0,0]:[0,1,0];
      const u=normal(cross(axis,ref)),v=normal(cross(axis,u)),aa=[],bb=[],mid=local(center([a,b]));
      for(let i=0;i<7;i++){
        const theta=i*2*Math.PI/7;
        const offset=u.map((value,k)=>r*(value*Math.cos(theta)+v[k]*Math.sin(theta)));
        aa.push(local(plus(a,offset)));bb.push(local(plus(b,offset)));
      }
      for(let i=0;i<7;i++){const j=(i+1)%7;polygon([aa[i],aa[j],bb[j],bb[i]],color,mid);}
      polygon(aa,color,mid);polygon(bb,color,mid);
    }
  };
}
function platform(){
  const terrain=model(0,0,0);
  const coast=[],edge=[],bottom=[],band=[];
  for(let i=0;i<48;i++){
    const a=i*Math.PI/24,r=6.35+.21*Math.sin(5*a)+.13*Math.cos(9*a)+.17*Math.sin(3*a+.7);
    coast.push([r*Math.cos(a),-.16,.88*r*Math.sin(a)]);
    edge.push([(r+.12)*Math.cos(a),-.33,.88*(r+.12)*Math.sin(a)]);
    band.push([(r+.09)*Math.cos(a),-.49,.88*(r+.09)*Math.sin(a)]);
    bottom.push([(r-.03)*Math.cos(a),-.79,.88*(r-.03)*Math.sin(a)]);
  }
  const shapes=[[coast,edge,palette.shore],[edge,band,palette.soil],[band,bottom,palette.basalt]];
  for(const [top,base,color] of shapes){
    for(let i=0;i<top.length;i++){
      const j=(i+1)%top.length;
      polygon([top[i],base[i],base[j],top[j]],color,[0,-.4,0],-12);
    }
  }
  polygon(coast,palette.grass,null,-15,true);
  const ocean=model(0,-.94,0),start=faces.length;
  ocean.cylinder(0,0,0,6.76,.075,'#274c63',56);
  ocean.cylinder(0,-.045,0,6.94,.045,'#1d3c53',56);
  faces.slice(start).forEach(face=>face.bias=-25);
  for(let i=0;i<40;i++){
    const a=i*2.39996,r=5.98+(i%4)*.2,x=r*Math.cos(a),z=r*Math.sin(a);
    terrain.poly([[x-.15,-.837,z],[x+.14,-.837,z-.038],[x+.24,-.837,z+.008],[x-.08,-.837,z+.034]],i%3===0?'#47748b':'#345f76');
    faces[faces.length-1].bias=-22;
  }
}
function roadway(points,width,color){
  for(let i=0;i<points.length-1;i++){
    const [x,z]=points[i],[u,v]=points[i+1],d=Math.hypot(u-x,v-z),nx=(v-z)/d*width/2,nz=(x-u)/d*width/2;
    polygon([[x+nx,-.135,z+nz],[u+nx,-.135,v+nz],[u-nx,-.135,v-nz],[x-nx,-.135,z-nz]],color,null,-2,true);
    const cx=(u+x)/2,cz=(z+v)/2;
    polygon([[cx-(u-x)*.14,-.13,cz-(v-z)*.14],[cx+(u-x)*.14,-.13,cz+(v-z)*.14],[cx+(u-x)*.14+nx*.1,-.13,cz+(v-z)*.14+nz*.1],[cx-(u-x)*.14+nx*.1,-.13,cz-(v-z)*.14+nz*.1]],'#b9c7a9',null,-1.8,true);
  }
}
function tree(x,z,h,type=0){
  const m=model(x,-.135,z);
  m.cylinder(0,0,0,.072,h*.48,'#6a5c50',7);
  if(type) {
    m.ball(0,h*.63,0,h*.29,h*.39,h*.29,'#78a390',8,4);
    m.ball(.12,h*.61,.06,h*.21,h*.26,h*.2,'#589783',8,4);
  } else {
    m.cylinder(0,h*.26,0,h*.32,h*.51,'#4c9584',8,.07);
    m.cylinder(0,h*.56,0,h*.25,h*.44,'#6baa8b',8,.012);
  }
}
function warehouse(x,z,angle,type){
  const m=model(x,0,z,angle),cold=type==='power';
  m.box(0,-.145,0,2.75,.16,2.18,'#627e84');
  m.box(0,.015,0,2.24,1.31,1.62,cold?'#bccfca':'#acc8dc');
  m.box(0,1.33,0,2.43,.14,1.79,'#e1e4d4');
  m.box(0,1.47,-.09,2.29,.11,1.52,cold?'#93b0be':'#567998');
  m.box(-.83,1.59,-.48,.38,.17,.40,'#728d9e');
  m.box(-.33,1.59,-.48,.38,.17,.40,'#728d9e');
  m.box(.61,.03,.824,.72,.86,.04,palette.dark);
  for(let j=0;j<7;j++)m.box(.61,.12+j*.096,.856,.64,.035,.021,'#75949f');
  m.box(.61,.91,.9,.84,.11,.23,'#527c8b');
  m.box(-.57,.30,.829,.52,.47,.045,'#54778c');
  m.box(-.57,.33,.858,.45,.40,.013,'#a0d6e2');
  m.box(-.57,.34,.873,.035,.38,.012,'#537386');
  m.box(-1.08,.04,.86,.085,.78,.08,'#7097a9');
  for(const ax of [.17,1.04])m.cylinder(ax,.015,1.03,.049,.31,'#f3b770',8);
  if(cold){
    for(const a of [0,Math.PI/3,Math.PI*2/3]){
      const u=Math.cos(a)*.19,v=Math.sin(a)*.19;
      m.bar([-.55-u,1.026-v,.844],[-.55+u,1.026+v,.844],.014,'#397995');
    }
  } else {
    m.box(-.55,.92,.838,.52,.23,.04,'#d69d61');
  }
}
function robot(x,z){
  const m=model(x,0,z,-.12);
  m.cylinder(0,-.13,0,.85,.13,'#57777c',14);
  m.box(-.26,.02,.035,.20,.22,.35,'#415473');
  m.box(.26,.02,.035,.20,.22,.35,'#415473');
  m.ball(0,.43,0,.40,.30,.29,'#83aee5');
  m.ball(0,.91,0,.47,.34,.34,'#c9dafa',16,7);
  m.ball(0,.93,.22,.38,.22,.17,'#273e6b',16,6);
  for(const eye of [-.139,.139])m.ball(eye,.97,.377,.059,.055,.025,'#8cf3d9',10,5);
  m.ball(-.425,.91,0,.12,.14,.14,'#7899d2',9,4);
  m.ball(.425,.91,0,.12,.14,.14,'#7899d2',9,4);
  m.bar([0,1.21,0],[.07,1.39,0],.034,'#bbd0e9');
  m.ball(.07,1.405,0,.079,.079,.079,'#b7e7a9',10,5);
  m.bar([-.3,.53,0],[-.51,.39,.15],.079,'#96b7ec');
  m.bar([.31,.51,0],[.52,.63,.16],.075,'#96b7ec');
  m.ball(.53,.65,.16,.094,.085,.09,'#cbdeee',8,4);
}
function engineer(x,z,variant){
  const m=model(x,0,z,.20);
  m.cylinder(0,-.135,0,.77,.135,'#668581',14);
  for(const a of [-.132,.132]){
    m.box(a,.015,.066,.20,.16,.33,'#304358');
    m.bar([a,.15,0],[a,.65,0],.095,'#446382');
  }
  m.ball(0,.90,0,.277,.34,.177,variant==='customers'?'#8f8dc2':'#df9158',12,6);
  m.box(0,.857,.184,.31,.054,.013,'#e7d7a6');
  m.bar([-.22,1.055,.01],[-.37,.85,.12],.072,'#c78455');
  m.bar([-.37,.85,.12],[-.28,.76,.28],.059,'#bc865f');
  m.bar([.22,1.055,.01],[.37,.89,.11],.072,'#c78455');
  m.bar([.37,.89,.11],[.29,.96,.31],.061,'#ba865f');
  m.box(.23,.84,.33,.24,.28,.048,'#c1d6df',.08);
  m.box(.23,.89,.362,.14,.032,.012,'#5b819b',.08);
  m.ball(0,1.35,.025,.201,.234,.177,'#c68a64',14,8);
  m.ball(0,1.545,0,.245,.129,.197,'#f4c86f',13,6);
  m.box(0,1.487,.135,.443,.035,.235,'#eaba69');
  for(const eye of [-.072,.072])m.ball(eye,1.376,.169,.021,.024,.021,'#25374c',7,4);
}
function crate(m,x,y,z,w,h,d,color){
  m.box(x,y,z,w,h,d,color);
  for(const j of [-1,1])m.box(x+j*w*.3,y+h-.01,z,.036,.027,d+.008,'#d8bb8a');
}
function lorry(m,x,z,color){
  m.box(x,.18,z,1.06,.27,.48,'#38586d');
  m.box(x-.24,.43,z,.56,.42,.45,color);
  m.box(x+.32,.43,z,.43,.38,.45,'#d9e4e4');
  m.box(x+.35,.57,z+.23,.25,.15,.022,'#4d8ba7');
  m.box(x+.551,.51,z,.03,.18,.38,'#708b9c');
  for(const xx of [x-.36,x+.34])for(const zz of [z-.24,z+.24])m.ball(xx,.19,zz,.115,.115,.065,'#233549',8,4);
}
function supplier(x,z,variant){
  const m=model(x,0,z,-.18);
  m.box(0,-.14,0,2.85,.16,2.35,'#789095');
  m.box(.04,.02,-.27,2.22,1.06,1.47,'#b89474');
  m.box(.04,1.08,-.27,2.35,.15,1.57,'#d9bd8e');
  m.box(.54,.04,.475,.67,.75,.027,'#38506a');
  for(let k=0;k<6;k++)m.box(.54,.14+k*.09,.493,.58,.03,.021,'#7d97a5');
  m.box(-.54,.51,.48,.72,.25,.033,'#a6c4cc');
  for(const k of [-.78,-.55,-.32])m.box(k,.52,.505,.035,.22,.017,'#566f82');
  m.box(.04,1.22,-.45,1.21,.085,.61,variant==='pilot'?'#7ebcad':'#65829d');
  m.box(-.82,.02,.70,.42,.20,.38,'#cda26a');
  crate(m,-.78,.22,.69,.41,.32,.35,'#d1a873');
  crate(m,-1.05,.015,1.05,.35,.30,.32,'#b58c6b');
  lorry(m,.62,1.36,variant==='customers'?'#809cbf':'#d0a777');
}
function solar(m,x,z){
  m.box(x,.02,z,.15,.27,.53,'#8aa5a6');
  const left=x-.43,right=x+.43,near=z+.28,far=z-.29;
  const panel=[[left,.30,near],[right,.30,near],[right,.57,far],[left,.57,far]];
  m.poly(panel,'#7cb6ca');
  for(let j=0;j<2;j++)for(let i=0;i<3;i++){
    const lx=left+.023+i*.28,rx=lx+.255;
    const za=near-.02-j*.28,zb=za-.243;
    const y=p=>.30+(near-p)/(near-far)*.27+.011;
    m.poly([[lx,y(za),za],[rx,y(za),za],[rx,y(zb),zb],[lx,y(zb),zb]],i%2===0?'#3f74a4':'#4e84ad');
  }
}
function product(x,z,variant){
  const m=model(x,0,z,.07);
  m.box(0,-.13,0,2.52,.16,2.1,'#799c90');
  if(variant==='customers'){
    m.box(-.11,.07,0,1.39,.34,.74,'#6287ae');
    m.box(-.11,.42,0,1.39,.14,.62,'#a6b8c4');
    for(let i=0;i<5;i++)m.box(-.61+i*.245,.57,0,.075,.06,.61,'#5a6a82');
    m.bar([.40,.32,-.29],[.40,1.29,-.29],.071,'#829ea9');
    m.box(.18,1.22,-.06,.39,.25,.36,'#3b5472');
    m.ball(.16,1.344,.141,.093,.095,.046,'#88cbee',10,4);
    crate(m,.05,.57,.04,.25,.24,.29,'#ddb27c');
  }else if(variant==='pilot'){
    for(const x of [-.55,.28]){
      m.box(x,.02,-.2,.32,.99,.42,'#b0dbca');
      m.box(x,.63,.023,.23,.29,.025,'#3f8273');
      m.box(x,.75,.042,.14,.075,.018,'#97e6bf');
      m.bar([x+.21,.68,-.08],[x+.25,.30,.17],.024,'#314e5a');
    }
    lorry(m,.42,.65,'#72acb7');
  }else{
    m.box(-.14,.04,-.27,1.61,.83,.92,'#bad5c5');
    m.box(-.14,.88,-.27,1.69,.089,1.00,'#dae5d4');
    for(const x of [-.67,-.29,.08,.44]){
      m.box(x,.14,.199,.27,.56,.025,'#648f88');
      m.box(x+.079,.32,.222,.034,.17,.013,'#b3d2ba');
    }
    m.box(-.12,.92,.217,.41,.061,.032,'#77c66c');
    m.cylinder(.94,.03,-.38,.138,.63,'#6e9aa6',10);
    solar(m,-.54,.62);
    solar(m,.47,.68);
  }
}
function buildWorld(key){
  faces=[];
  platform();
  roadway([[-5.1,-.31],[-4.0,-.52],[-2.4,-.19],[-1.12,-.21],[.03,-.57],[1.18,-.55],[2.30,-.22],[3.7,.16],[4.93,.62]],.52,palette.path);
  roadway([[-.99,-.17],[-.98,.43],[-.78,1.17],[-.44,2.28],[-.24,3.98]],.31,'#729591');
  roadway([[2.3,-.22],[2.44,.95],[2.43,1.78]],.42,palette.path);
  const landscape=[
    [-5.2,-1.55,.78],[-4.73,-2.5,.91],[-4.44,-2.05,.62],[-3.93,-3.02,.73],[-2.63,-3.71,1.03],[-2.1,-3.55,.70],
    [.11,-3.78,.92],[.47,-3.38,.69],[1.1,-3.61,.95],[1.57,-3.31,.66],[2.0,-3.58,.85],[4.69,-1.69,.82],[4.93,-1.19,.68],
    [4.82,1.48,.72],[4.37,2.16,.94],[4.34,2.77,.70],[.82,4.19,.78],[.26,4.01,.64],[-.95,4.41,.89],
    [-3.28,2.99,.7],[-3.71,2.58,.90],[-3.84,2.08,.68],[-4.75,1.08,.82],[-5.19,.67,.68]
  ];
  landscape.forEach(([x,z,h],i)=>tree(x,z,h,i%4===0));
  const m=model(0,0,0);
  for(let i=0;i<16;i++){
    const angle=i*2.4,r=4.15+(i%4)*.37,x=r*Math.cos(angle),z=r*Math.sin(angle)*.82;
    if(worldPositions.every(([a,b])=>Math.hypot(a-x,b-z)>1.1)){
      m.ball(x,-.116,z,.15+(i%4)*.022,.09,.15,i%3===1?'#93a69a':'#6d9382',7,3);
    }
  }
  warehouse(...worldPositions[0],.12,key);
  robot(...worldPositions[1]);
  engineer(...worldPositions[2],key);
  supplier(...worldPositions[3],key);
  product(...worldPositions[4],key);
  worldKey=key;
}
const routePaths=[
  [[-3.05,.85,-.55],[-3.66,.88,1.38],[-2.73,1.05,1.72],[-2.32,.88,2.40]],
  [[-1.23,.82,2.37],[-.83,1.26,1.31],[-.63,1.71,.04],[.01,1.34,.31]],
  [[.88,1.17,.25],[1.43,1.89,-.13],[1.90,1.26,-.34],[2.35,.75,-.48]],
  [[3.46,.57,-.26],[4.20,.96,.60],[4.48,.99,2.04],[3.57,.66,2.43]],
  [[1.83,.58,2.91],[.75,.84,5.75],[-5.10,.60,3.32],[-4.22,.65,-.50]],
  [[-2.56,1.36,-1.48],[-1.26,2.65,-3.72],[1.42,2.62,-3.59],[2.31,1.24,-1.59]]
];
function interpolate(points,t){
  const k=1-t;
  return [0,1,2].map(i=>k**3*points[0][i]+3*k*k*t*points[1][i]+3*k*t*t*points[2][i]+t**3*points[3][i]);
}
function projection(){
  const cy=Math.cos(view.yaw),sy=Math.sin(view.yaw),ct=Math.cos(view.tilt),st=Math.sin(view.tilt);
  const scale=Math.min(worldWidth/15.0,worldHeight/8.9);
  const out=[sy*ct,st,cy*ct];
  const eye=p=>dot(p,out);
  const screen=p=>[worldWidth/2+(p[0]*cy-p[2]*sy)*scale,worldHeight*.555+(p[0]*sy*st+p[2]*cy*st-p[1]*ct)*scale];
  return {screen,eye,out,scale};
}
function drawWorld(time=0){
  if(!worldWidth||!worldHeight||!worldKey)return;
  const ctx=worldContext,{screen,eye,out,scale}=projection();
  const ratio=worldCanvas.width/worldWidth;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,worldWidth,worldHeight);
  const queue=[];
  for(const face of faces){
    if(face.twoSided||dot(face.n,out)>-.02){
      queue.push({depth:eye(face.at)+face.bias,face});
    }
  }
  for(const [i,[type,,,reverse]] of examples[worldKey].routes.entries()){
    const visible=currentFilter==='all'||type===currentFilter;
    if(!visible)continue;
    const route=routePaths[i],color=flows[type].color;
    const alpha=currentFilter==='all'?.72:.97;
    for(let t=0;t<30;t++){
      const a=interpolate(route,t/30),b=interpolate(route,(t+1)/30);
      if(type==='money'&&t%4===2)continue;
      queue.push({depth:eye(center([a,b]))+.11,line:[a,b],color,alpha});
    }
    const arrowAt=reverse?.14:.85;
    const at=interpolate(route,arrowAt);
    const prev=interpolate(route,arrowAt+(reverse?.024:-.024));
    queue.push({depth:eye(at)+.12,arrow:[at,prev],color,alpha});
    const progress=time?(time/6300+i*.145)%1:.39+i*.045;
    const position=interpolate(route,reverse?1-progress:progress);
    queue.push({depth:eye(position)+.13,dot:position,color,alpha});
  }
  queue.sort((a,b)=>a.depth-b.depth);
  const light=normal([-.45,.83,.66]);
  for(const item of queue){
    if(item.face){
      const {points,n,color}=item.face;
      ctx.globalAlpha=1;
      const shading=.73+.30*Math.max(0,dot(n,light))+.11*Math.max(0,dot(n,out));
      const painted=tint(color,shading);
      ctx.fillStyle=painted;ctx.strokeStyle=painted;ctx.lineWidth=.48;
      ctx.beginPath();
      for(const [i,p] of points.entries()){
        if(i===0)ctx.moveTo(...screen(p));else ctx.lineTo(...screen(p));
      }
      ctx.closePath();ctx.fill();ctx.stroke();
    }else if(item.line){
      ctx.lineCap='round';
      ctx.strokeStyle=item.color;ctx.lineWidth=Math.max(1.3,scale*.043);ctx.globalAlpha=item.alpha;
      ctx.beginPath();ctx.moveTo(...screen(item.line[0]));ctx.lineTo(...screen(item.line[1]));ctx.stroke();
    }else if(item.arrow){
      const [p,q]=item.arrow.map(screen);
      const [dx,dy]=normal(minus(p,q));
      const k=Math.max(4,scale*.12);
      ctx.fillStyle=item.color;ctx.globalAlpha=item.alpha;
      ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(p[0]-dx*k+dy*k*.52,p[1]-dy*k-dx*k*.52);
      ctx.lineTo(p[0]-dx*k-dy*k*.52,p[1]-dy*k+dx*k*.52);ctx.closePath();ctx.fill();
    }else{
      const [x,y]=screen(item.dot);
      const r=Math.max(2,scale*.071);
      ctx.fillStyle=item.color;ctx.globalAlpha=.20;
      ctx.beginPath();ctx.arc(x,y,r*2.2,0,Math.PI*2);ctx.fill();
      ctx.globalAlpha=1;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    }
  }
  ctx.globalAlpha=1;
  const labelNodes=worldLabels.querySelectorAll('button');
  for(const [i,button] of Array.from(labelNodes).entries()){
    const [x,z]=worldPositions[i];
    const [px,py]=screen([x,markerHeights[i]+.28,z]);
    button.style.left=px+'px';button.style.top=py+'px';
  }
}
function updateOrbitButton(){
  orbitButton.textContent=running?'Pause motion':'Play motion';
  orbitButton.setAttribute('aria-pressed',String(!running));
}
function updateFrameBehavior(){
  cancelAnimationFrame(frameRequest);
  lastFrame=0;
  if(running)frameRequest=requestAnimationFrame(playFrame);
  else drawWorld();
  updateOrbitButton();
}
function playFrame(t){
  const delta=lastFrame?Math.min(t-lastFrame,80):0;
  if(delta<31&&lastFrame){frameRequest=requestAnimationFrame(playFrame);return;}
  lastFrame=t;
  if(!pointer)view.yaw=(view.yaw+delta*.00010)%(Math.PI*2);
  drawWorld(t);
  frameRequest=requestAnimationFrame(playFrame);
}
function setWorld(key,filter='all',selected=-1){
  if(worldKey!==key)buildWorld(key);
  currentFilter=filter;
  worldSelection=selected;
  worldLabels.querySelectorAll('button').forEach((label,index)=>{
    label.textContent=shownNames[key][index];
    label.setAttribute('aria-pressed',String(selected===index));
  });
  drawWorld();
}
function turn(angle){
  running=false;view.yaw=(view.yaw+angle)%(Math.PI*2);
  updateFrameBehavior();
}
let ro=null;
function initWorld(selectNode){
  for(let i=0;i<5;i++){
    const label=document.createElement('button');
    label.type='button';
    label.className='object-label';
    label.addEventListener('click',()=>{running=false;updateFrameBehavior();selectNode(i);});
    worldLabels.append(label);
  }
  const measure=()=>{
    worldWidth=stage.clientWidth;worldHeight=stage.clientHeight;
    if(!worldWidth||!worldHeight)return;
    const resolution=Math.min(2,devicePixelRatio||1);
    worldCanvas.width=Math.round(worldWidth*resolution);
    worldCanvas.height=Math.round(worldHeight*resolution);
    drawWorld();
  };
  ro=new ResizeObserver(measure);ro.observe(stage);
  measure();
  orbitButton.addEventListener('click',()=>{running=!running;updateFrameBehavior();});
  resetButton.addEventListener('click',()=>{view={...initialView};running=false;updateFrameBehavior();});
  leftButton.addEventListener('click',()=>turn(-Math.PI/7));
  rightButton.addEventListener('click',()=>turn(Math.PI/7));
  worldMotion.addEventListener('change',event=>{if(event.matches){running=false;updateFrameBehavior();}});
  stage.addEventListener('keydown',event=>{
    if(event.target!==stage)return;
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();turn(event.key==='ArrowLeft'?-.27:.27);}
  });
  worldCanvas.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    running=false;updateFrameBehavior();
    pointer={id:event.pointerId,lastX:event.clientX,lastY:event.clientY};
    worldCanvas.setPointerCapture(event.pointerId);
  });
  worldCanvas.addEventListener('pointermove',event=>{
    if(pointer?.id!==event.pointerId)return;
    view.yaw+=(event.clientX-pointer.lastX)*.010;
    view.tilt=Math.max(.34,Math.min(.90,view.tilt+(event.clientY-pointer.lastY)*.005));
    pointer.lastX=event.clientX;pointer.lastY=event.clientY;
    drawWorld();
  });
  const endDrag=event=>{if(pointer?.id===event.pointerId)pointer=null;};
  worldCanvas.addEventListener('pointerup',endDrag);
  worldCanvas.addEventListener('pointercancel',endDrag);
  worldCanvas.addEventListener('lostpointercapture',endDrag);
  updateFrameBehavior();
}

const note=document.getElementById('network-note');
const filterButtons=[...document.querySelectorAll('.filter')];
const exampleButtons=[...document.querySelectorAll('.example')];
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let key='power', active='all', selected=-1;

function describe() {
  const demo=examples[key];
  note.replaceChildren();
  const strong=document.createElement('strong');
  if(selected>=0){
    const [name,,,description]=demo.nodes[selected];
    strong.textContent=name+'. ';
    note.append(strong,document.createTextNode(description));
  }else if(active==='all'){
    note.append(document.createTextNode(demo.summary));
  }else{
    const lines=demo.routes.filter(([type])=>type===active);
    strong.textContent=flows[active].label+'. ';
    note.append(strong,document.createTextNode(lines.length ? lines.map(([, ,description])=>description).join(' ') : 'This example has no flow of this type.'));
  }
}
function selectNode(index){
  selected=selected===index?-1:index;
  describe();
  setWorld(key,active,selected);
}
function showExample(example,setRequest=false){
  key=example;
  selected=-1;
  active='all';
  const demo=examples[key];
  document.getElementById('map-title').textContent=demo.title;
  exampleButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.example===key)));
  filterButtons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.flow==='all')));
  if(setRequest){document.getElementById('need').value=demo.request;if(options.onExample)options.onExample();}
  describe();
  setWorld(key,active,selected);
}
filterButtons.forEach(button=>button.addEventListener('click',()=>{
  active=button.dataset.flow;
  selected=-1;
  filterButtons.forEach(filter=>filter.setAttribute('aria-pressed',String(filter===button)));
  describe();
  setWorld(key,active,selected);
}));
exampleButtons.forEach(button=>button.addEventListener('click',()=>showExample(button.dataset.example,true)));
document.getElementById('request').addEventListener('submit',event=>{
  event.preventDefault();
  const raw=document.getElementById('need').value.trim();
  if(!raw)return;
  const value=raw.toLowerCase();
  const matching=/pilot|fleet|charg/.test(value)?'pilot':/customer|inspect|buyer/.test(value)?'customers':'power';
  showExample(matching);
  if(options.onRequest)options.onRequest(raw);
  if(window.innerWidth<741)document.getElementById('network').scrollIntoView({behavior:reduced.matches?'instant':'smooth',block:'nearest'});
});
initWorld(selectNode);
showExample('power');

return function stop(){ cancelAnimationFrame(frameRequest); if(ro)ro.disconnect(); };
};
