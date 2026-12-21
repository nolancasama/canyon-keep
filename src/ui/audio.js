export class Audio {
  constructor(){this.context=null;this.muted=false;this.last={};}
  unlock(){try{if(!this.context)this.context=new (window.AudioContext||window.webkitAudioContext)();if(this.context.state==='suspended')this.context.resume().catch(()=>{});}catch{/* Audio is optional; browsers without it remain playable. */}}
  tone(freq,duration=.15,type='sine',volume=.06,endFreq=freq){if(!this.context||this.muted||this.context.state!=='running')return;try{const a=this.context,t=a.currentTime,o=a.createOscillator(),g=a.createGain();o.type=type;o.frequency.setValueAtTime(Math.max(1,freq),t);o.frequency.exponentialRampToValueAtTime(Math.max(1,endFreq),t+duration);g.gain.setValueAtTime(volume,t);g.gain.exponentialRampToValueAtTime(.0001,t+duration);o.connect(g);g.connect(a.destination);o.start(t);o.stop(t+duration);}catch{}}
  noise(duration=.3,volume=.1,cutoff=600){if(!this.context||this.muted||this.context.state!=='running')return;try{const a=this.context,t=a.currentTime,b=a.createBuffer(1,Math.ceil(a.sampleRate*duration),a.sampleRate),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*(1-i/d.length);const s=a.createBufferSource(),g=a.createGain(),f=a.createBiquadFilter();s.buffer=b;f.type='lowpass';f.frequency.value=cutoff;g.gain.setValueAtTime(volume,t);g.gain.exponentialRampToValueAtTime(.001,t+duration);s.connect(f);f.connect(g);g.connect(a.destination);s.start();}catch{}}
  event(e){if(!this.context||this.muted)return;
    // A burning zombie's cry: a falling, wavering voice-like tone over hiss.
    if(e.type==='zombieScream'){this.noise(.9,.05,1400);this.tone(720,.85,'sawtooth',.03,260);setTimeout(()=>this.tone(560,.5,'triangle',.025,300),220);return;}
    if(e.type==='zombieAlarm'){this.tone(392,.42,'triangle',.075,294);setTimeout(()=>this.tone(523,.46,'triangle',.052,392),180);return;}
    const now=this.context.currentTime;if(now-(this.last[e.type]??-10)<.065)return;this.last[e.type]=now;
    if(e.type==='sensorFire'){this.tone(520,.09,'triangle',.025,960);return;}
    if(e.type==='reserveDeploy'){this.tone(440,.12,'triangle',.025,590);return;}
    if(e.type==='launcherFire'){this.noise(.09,.045,1800);this.tone(240,.12,'triangle',.055,65);this.tone(1300,.06,'sine',.025,420);return;}
    if(e.type==='wallRaise'||e.type==='wallLower'){this.noise(.35,.045,650);this.tone(e.type==='wallRaise'?100:170,.35,'sawtooth',.018,e.type==='wallRaise'?170:65);return;}
    if(e.type==='wallSkip'){this.tone(220,.15,'triangle',.025,150);return;}
    if(e.type==='golemAwaken'){this.noise(.6,.19,700);this.tone(55,.65,'sine',.2,25);this.tone(170,.55,'triangle',.05,260);return;}
    if(e.type==='golemSlam'){this.tone(75,.25,'sine',.09,30);this.noise(.18,.055,550);return;}
    if(e.type==='golemCrumble'){this.noise(.4,.08,850);return;}
    if(e.type==='spikeHit'){this.tone(900,.045,'triangle',.012,450);return;}
    if(e.type==='rally'){this.tone(147,.9,'sawtooth',.06,147);setTimeout(()=>this.tone(196,1.1,'sawtooth',.06,196),380);setTimeout(()=>this.tone(220,1.4,'triangle',.05,220),820);return;}
    if(e.type==='castleFront'){this.tone(110,1.2,'sawtooth',.035,98);return;}
    if(e.type==='oilPour'){this.noise(.9,.05,1400);return;}
    if(e.type==='oilSplash'){this.noise(1.1,.14,2400);this.tone(90,.35,'sine',.08,40);return;}
    if(e.type==='murderHoles'){this.noise(.25,.12,500);this.tone(70,.3,'sine',.12,30);return;}
    if(e.type==='supplyCutoff'){this.tone(440,.12,'square',.02,330);return;}
    if(e.type==='supplyDelivered'){this.tone(760,.05,'triangle',.012,900);return;}
    switch(e.type){case'arrow':this.tone(680,.1,'triangle',.025,150);break;case'chisel':this.tone(1600,.04,'square',.013,800);break;case'explosion':this.noise(.5,.23,850);this.tone(85,.4,'sine',.2,24);break;case'pendulumRelease':this.tone(90,.7,'sawtooth',.06,230);this.noise(.8,.06,300);break;case'pendulumHit':case'pendulumImpact':this.tone(65,.55,'sine',.23,20);this.noise(.4,.12,900);break;case'bossSlam':this.tone(55,.4,'sine',.16,20);this.noise(.3,.09,500);break;case'bossSpawn':this.tone(110,1.6,'sawtooth',.045,92);this.tone(165,1.3,'triangle',.07,138);break;case'victory':this.tone(262,.4,'triangle',.08);setTimeout(()=>this.tone(330,.45,'triangle',.08),140);setTimeout(()=>this.tone(392,.7,'triangle',.08),280);break;case'defeat':this.tone(180,.6,'triangle',.08,120);setTimeout(()=>this.tone(110,.8,'triangle',.08,65),220);break;}
  }
  // Evacuation alarm (DESIGN_DECISIONS 2026-12-21): a rising two-tone siren
  // when sounded, a falling chime for the all-clear; once per toggle.
  alarm(on){if(!this.context||this.muted)return;const at=t=>setTimeout(t.fn,t.ms);
    if(on)for(let i=0;i<3;i++){at({ms:i*420,fn:()=>this.tone(520,.36,'sawtooth',.045,880)});}
    else{this.tone(660,.22,'sine',.05,660);at({ms:220,fn:()=>this.tone(495,.32,'sine',.05,440)});}}
  toggle(){this.muted=!this.muted;return this.muted;}
}
