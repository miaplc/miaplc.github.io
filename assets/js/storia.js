/* Storia delle versioni: linea del tempo con le bolle, per la pagina Aggiornamenti.
   I dati stanno in storia-dati.js, che build.py rifà a ogni pubblicazione dai file VERSIONI.md. */
(function(){
"use strict";
var S=window.MIA_STORIA, c=document.getElementById('storia'); if(!S||!c||!c.getContext) return;
var DATI=S.dati, LINGUA=(document.documentElement.lang||'it').slice(0,2);
var TX={it:{oggi:'oggi',inizio:'inizio il 26 aprile',vm:'VM del PLC','@fw':'dentro il firmware','@nonum':'senza numero','@adr':'architettura decisa','@ed1':'primo editor ladder'},
  en:{oggi:'today',inizio:'started on 26 April',vm:'PLC VM','@fw':'inside the firmware','@nonum':'no number','@adr':'architecture decided','@ed1':'first ladder editor'},
  es:{oggi:'hoy',inizio:'inicio el 26 de abril',vm:'VM del PLC','@fw':'dentro del firmware','@nonum':'sin número','@adr':'arquitectura decidida','@ed1':'primer editor ladder'},
  de:{oggi:'heute',inizio:'Start am 26. April',vm:'SPS-VM','@fw':'in der Firmware','@nonum':'ohne Nummer','@adr':'Architektur festgelegt','@ed1':'erster Ladder-Editor'},
  fr:{oggi:"aujourd'hui",inizio:'début le 26 avril',vm:"VM de l'automate",'@fw':'dans le firmware','@nonum':'sans numéro','@adr':'architecture décidée','@ed1':'premier éditeur ladder'},
  pl:{oggi:'dziś',inizio:'start 26 kwietnia',vm:'VM sterownika','@fw':'w firmware','@nonum':'bez numeru','@adr':'architektura ustalona','@ed1':'pierwszy edytor ladder'},
  uk:{oggi:'сьогодні',inizio:'початок 26 квітня',vm:'VM ПЛК','@fw':'у прошивці','@nonum':'без номера','@adr':'архітектуру визначено','@ed1':'перший ladder-редактор'},
  zh:{oggi:'今天',inizio:'始于 4 月 26 日',vm:'PLC 虚拟机','@fw':'包含在固件中','@nonum':'无编号','@adr':'架构已确定','@ed1':'第一个梯形图编辑器'},
  ru:{oggi:'сегодня',inizio:'начало 26 апреля',vm:'VM ПЛК','@fw':'внутри прошивки','@nonum':'без номера','@adr':'архитектура определена','@ed1':'первый ladder-редактор'}}, TL=TX[LINGUA]||TX.en;
function tv(v){ return v.charAt(0)==='@'?(TL[v]||v):v; }
// la linea arriva al giorno in cui si guarda la pagina, non a quello dell'ultima pubblicazione
var T0=Date.UTC(2026,3,1), ADESSO=new Date(), OGGI=Math.max(S.ultimo,Math.floor((Date.UTC(ADESSO.getFullYear(),ADESSO.getMonth(),ADESSO.getDate())-T0)/864e5)), INIZIO=182, NOTE=209;   // giorni dal 1 aprile 2026; 182 = 30 settembre, prima copia datata dell'editor; 209 = 27 ottobre, prime note di versione
var COPIE=[25,26,26,182,182,182,182,182,183,184,185,185,186,186,187,187,187,196,197,198,199,202];   // copie di lavoro dell'editor (MiaPlc/backup)
var PACC=[["MiaPlc","MIAplc editor","#3fb6ff"],["MiaPlc-idf","MIAplc firmware","#4ade80"],["MiaConfig","MIAconfig","#fbbf24"],["MiaHmi-idf","MIAhmi","#f472b6"],["VM",TL.vm,"#e2e8f0"],
          ["MiauLink","µLink","#a78bfa"],["MiaComponents","MIAcomponents","#5eead4"],["MiaExamples","MIAexamples","#fb923c"],["MIAlang","MIAlang","#a3e635"],["MIAloader","MIAloader","#f87171"]];
var FD, FM; try{ FD=new Intl.DateTimeFormat(LINGUA,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}); FM=new Intl.DateTimeFormat(LINGUA,{month:'short',timeZone:'UTC'}); }catch(e){ FD=FM=null; }
var x=c.getContext('2d'), W=0, H=0, dpr=1, fermo=window.matchMedia('(prefers-reduced-motion:reduce)').matches;
var FONTE=getComputedStyle(document.body).fontFamily, conta=[]; for(var i=0;i<=OGGI;i++) conta.push(0); for(var k in DATI) DATI[k].forEach(function(r){ if(/^[0-9]/.test(r[1])) conta[r[0]]++; }); COPIE.forEach(function(g){ conta[g]++; }); var maxC=Math.max.apply(null,conta);

// scala a due tratti: aprile–ottobre stretto (non ci sono note datate), dal 27 ottobre largo
var M=24, TAGLIO=0.2;
function xDi(g){ var w=W-2*M; return g<=INIZIO ? M+w*TAGLIO*g/INIZIO : M+w*(TAGLIO+(1-TAGLIO)*(g-INIZIO)/(OGGI-INIZIO)); }
function gDi(px){ var w=W-2*M, f=(px-M)/w; var g=f<=TAGLIO ? f/TAGLIO*INIZIO : INIZIO+(f-TAGLIO)/(1-TAGLIO)*(OGGI-INIZIO); return Math.max(0,Math.min(OGGI,Math.round(g))); }
function yL(){ return H-98; }
function dataDi(g){ var d=new Date(T0+g*864e5); return FD?FD.format(d):d.toISOString().slice(0,10); }
function versione(repo,g){ var r=DATI[repo], v=null; for(var i=0;i<r.length&&r[i][0]<=g;i++) v=r[i][1]; return v; }
function stato(g){ var s=[]; PACC.forEach(function(p){ var v=versione(p[0],g); if(v) s.push({id:p[0],nome:p[1],col:p[2],ver:tv(v)}); });
  if(!s.length) s.push({id:'esp',nome:'EspPlc editor',col:'#3fb6ff',ver:TL.inizio}); return s; }

// --- bolle: ellissi legate al cursore da un filo, si respingono e rimbalzano
var B={}, cur={x:0,y:0,g:OGGI}, mira={x:0,g:OGGI}, tAgg=0;
function misuraTesto(b){ x.font='600 13px '+FONTE; var a=x.measureText(b.nome).width; x.font='600 14px ui-monospace,Consolas,monospace'; var v=x.measureText(b.ver).width; b.rx=Math.max(44,Math.max(a,v)/2+(W<620?11:16)); b.ry=W<620?23:25; }
function aggiorna(g){ var s=stato(g), vivi={};
  s.forEach(function(q,i){ var b=B[q.id]; vivi[q.id]=1;
    if(!b){ b=B[q.id]={x:cur.x+(Math.random()-0.5)*40,y:cur.y-40-Math.random()*30,vx:0,vy:0,a:0,pop:1,fase:Math.random()*6.3}; }
    if(b.ver!==q.ver) b.pop=1; b.nome=q.nome; b.ver=q.ver; b.col=q.col; b.i=i; b.n=s.length; b.via=false; misuraTesto(b); });
  for(var id in B) if(!vivi[id]) B[id].via=true;
  document.getElementById('storia-data').textContent=dataDi(g);
  var ul=document.getElementById('storia-lista'); ul.textContent='';
  s.forEach(function(q){ var li=document.createElement('li'), d=document.createElement('i'), sp=document.createElement('span'); li.style.setProperty('--c',q.col); li.appendChild(d); li.appendChild(document.createTextNode(q.nome+' ')); sp.textContent=q.ver; li.appendChild(sp); ul.appendChild(li); }); }
function posto(b){ // il suo posto di riposo: un arco sopra il cursore, che si stringe vicino ai bordi
  var n=b.n, stretto=W<620, R1=Math.min(W*0.36,250), R2=Math.min(yL()-80,stretto?360:205), a=Math.PI*(n===1?0.5:0.08+0.84*b.i/(n-1));
  var cx=W<2*R1+140?W/2:Math.max(R1+70,Math.min(W-R1-70,cur.x));   // vicino ai bordi l'arco resta dentro la tela
  var px=cx-Math.cos(a)*R1, py=cur.y-40-Math.sin(a)*R2*((b.i%2)?1:(stretto?0.5:0.66))-(stretto?b.i*8:0);
  return [Math.max(b.rx+8,Math.min(W-b.rx-8,px)), Math.max(b.ry+8,py)]; }
function passo(dt,t){ var L=[], id; for(id in B) L.push(B[id]);
  L.forEach(function(b){ var p=posto(b); b.a+=((b.via?0:1)-b.a)*Math.min(1,dt*8); b.pop+=(0-b.pop)*Math.min(1,dt*6);
    b.vx+=(p[0]-b.x)*14*dt; b.vy+=(p[1]-b.y)*14*dt;
    b.vx+=Math.cos(t*0.9+b.fase)*16*dt; b.vy+=Math.sin(t*1.3+b.fase*1.7)*16*dt;
    var s=Math.pow(0.08,dt); b.vx*=s; b.vy*=s; b.x+=b.vx*dt; b.y+=b.vy*dt; });
  for(var r=0;r<14;r++){ if(r) L.forEach(muri); for(var i=0;i<L.length;i++) for(var j=i+1;j<L.length;j++){ var a=L[i], b=L[j]; if(a.via||b.via) continue;
    var kx=1/(a.rx+b.rx+6), ky=1/(a.ry+b.ry+6), dx=(b.x-a.x)*kx, dy=(b.y-a.y)*ky, d=Math.sqrt(dx*dx+dy*dy);
    if(d<1){ if(d<0.001){ dx=0.01; dy=0.01; d=0.014; } var nx=dx/d, ny=dy/d, sp=(1-d)/2;
      a.x-=nx*sp/kx; a.y-=ny*sp/ky; b.x+=nx*sp/kx; b.y+=ny*sp/ky;
      var ux=nx/kx, uy=ny/ky, ul=Math.sqrt(ux*ux+uy*uy); ux/=ul; uy/=ul; var rel=(b.vx-a.vx)*ux+(b.vy-a.vy)*uy;
      if(rel<0){ var imp=-rel*0.9; a.vx-=ux*imp; a.vy-=uy*imp; b.vx+=ux*imp; b.vy+=uy*imp; } } } }
  for(id in B) if(B[id].via&&B[id].a<0.02) delete B[id]; }

function muri(b){ var tetto=yL()-46-b.ry;
  if(b.x<b.rx+4){ b.x=b.rx+4; b.vx=Math.abs(b.vx)*0.8; } if(b.x>W-b.rx-4){ b.x=W-b.rx-4; b.vx=-Math.abs(b.vx)*0.8; }
  if(b.y<b.ry+4){ b.y=b.ry+4; b.vy=Math.abs(b.vy)*0.8; } if(b.y>tetto){ b.y=tetto; b.vy=-Math.abs(b.vy)*0.8; } }
function disegna(t){ var Y=yL(), g, px; x.setTransform(dpr,0,0,dpr,0,0); x.clearRect(0,0,W,H);
  // barre dei rilasci
  for(g=0;g<=OGGI;g++) if(conta[g]){ var h=4+34*conta[g]/maxC; x.fillStyle=g===cur.g?'#3fb6ff':(g<NOTE?'rgba(226,232,240,.3)':'rgba(63,182,255,.38)'); x.fillRect(xDi(g)-1.5,Y+10,3,h); }
  // linea: tratteggiata fino al 27 ottobre, piena dopo
  x.lineWidth=2; x.strokeStyle='#3b5488'; x.setLineDash([5,6]); x.beginPath(); x.moveTo(xDi(25),Y); x.lineTo(xDi(INIZIO),Y); x.stroke(); x.setLineDash([]);
  x.strokeStyle='#8fb6ff'; x.lineWidth=2.5; x.beginPath(); x.moveTo(xDi(INIZIO),Y); x.lineTo(xDi(OGGI),Y); x.stroke();
  // mesi
  x.font='500 11px ui-monospace,Consolas,monospace'; x.textAlign='center'; x.textBaseline='top';
  for(var m=3;;m++){ var dm=Date.UTC(2026,m,1); g=Math.round((dm-T0)/864e5); if(g>OGGI) break; px=xDi(g); x.fillStyle='#93a6c9'; x.fillRect(px-0.5,Y-5,1,10);
    if(m<9&&(W<560?m!==3&&m!==6:false)) continue; x.fillText(FM?FM.format(new Date(dm)).replace('.',''):String(m%12+1),px+(m>=9?16:0),Y+52); }
  x.textAlign='left'; x.fillStyle='#93a6c9'; x.fillText('EspPlc',xDi(0),Y-22); x.textAlign='right'; x.fillStyle='#dfe8f7'; x.fillText(TL.oggi,xDi(OGGI),Y-22);
  x.fillStyle='#8fb6ff'; x.beginPath(); x.arc(xDi(25),Y,4,0,6.3); x.fill(); x.beginPath(); x.arc(xDi(OGGI),Y,4,0,6.3); x.fill();
  // fili
  var L=[], id; for(id in B) L.push(B[id]);
  L.forEach(function(b){ x.globalAlpha=b.a*0.85; x.strokeStyle=b.col; x.lineWidth=1.3; x.beginPath(); x.moveTo(cur.x,cur.y);
    var mx=(cur.x+b.x)/2, my=(cur.y+b.y)/2+26; x.quadraticCurveTo(mx,my,b.x,b.y+b.ry*0.9); x.stroke(); }); x.globalAlpha=1;
  // cursore e data
  x.strokeStyle='rgba(223,232,247,.35)'; x.lineWidth=1; x.beginPath(); x.moveTo(cur.x,Y-14); x.lineTo(cur.x,Y+48); x.stroke();
  x.fillStyle='#fff'; x.beginPath(); x.arc(cur.x,Y,6,0,6.3); x.fill(); x.fillStyle='#07101f'; x.beginPath(); x.arc(cur.x,Y,2.5,0,6.3); x.fill();
  var et=dataDi(cur.g); x.font='600 13px ui-monospace,Consolas,monospace'; var tw=x.measureText(et).width+18, ex=Math.max(M+tw/2-10,Math.min(W-M-tw/2+10,cur.x));
  x.fillStyle='rgba(7,16,31,.92)'; x.strokeStyle='#3fb6ff'; x.lineWidth=1; rett(ex-tw/2,Y+58,tw,24,6); x.fill(); x.stroke(); x.fillStyle='#dfe8f7'; x.textAlign='center'; x.textBaseline='middle'; x.fillText(et,ex,Y+70.5);
  // bolle
  L.forEach(function(b){ var s=1+b.pop*0.16; x.save(); x.translate(b.x,b.y); x.scale(s,s); x.globalAlpha=b.a;
    x.beginPath(); x.ellipse(0,0,b.rx,b.ry,0,0,6.3); x.fillStyle='rgba(12,24,46,.94)'; x.fill(); x.lineWidth=1.6+b.pop*2; x.strokeStyle=b.col; x.stroke();
    x.textAlign='center'; x.textBaseline='middle'; x.fillStyle='#dfe8f7'; x.font='600 13px '+FONTE; x.fillText(b.nome,0,-8);
    x.fillStyle=b.col; x.font='600 14px ui-monospace,Consolas,monospace'; x.fillText(b.ver,0,9); x.restore(); }); }
function rett(a,b,w,h,r){ x.beginPath(); x.moveTo(a+r,b); x.arcTo(a+w,b,a+w,b+h,r); x.arcTo(a+w,b+h,a,b+h,r); x.arcTo(a,b+h,a,b,r); x.arcTo(a,b,a+w,b,r); x.closePath(); }

function misura(){ var r=c.getBoundingClientRect(); dpr=Math.min(window.devicePixelRatio||1,2); W=r.width; H=r.height; c.width=W*dpr; c.height=H*dpr; cur.x=xDi(cur.g); cur.y=yL(); mira.x=cur.x; for(var id in B) misuraTesto(B[id]); }
function punta(e){ var r=c.getBoundingClientRect(); mira.x=Math.max(M,Math.min(W-M,e.clientX-r.left)); mira.g=gDi(mira.x); tAgg=performance.now(); }
c.addEventListener('pointermove',punta); c.addEventListener('pointerdown',punta);
c.addEventListener('keydown',function(e){ var d=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0; if(!d) return; e.preventDefault(); mira.g=Math.max(0,Math.min(OGGI,mira.g+d)); mira.x=xDi(mira.g); tAgg=0; });
var prec=0, mostrato=-1;
function ciclo(ora){ var dt=Math.min(0.05,(ora-prec)/1000||0.016); prec=ora;
  cur.x+=(mira.x-cur.x)*Math.min(1,dt*40); cur.y=yL(); cur.g=gDi(cur.x);
  // le versioni seguono il cursore giorno per giorno, anche mentre si muove
  if(cur.g!==mostrato){ mostrato=cur.g; aggiorna(mostrato); }
  passo(dt,ora/1000); disegna(ora/1000); requestAnimationFrame(ciclo); }
misura(); window.addEventListener('resize',misura); aggiorna(OGGI); mostrato=OGGI;
for(var q=0;q<90;q++) passo(0.016,q*0.016);   // parte già distesa
requestAnimationFrame(ciclo);
})();
