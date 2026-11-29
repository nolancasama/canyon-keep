import { SIM_DT } from './config.js';
import { createGame } from './sim/campaign.js';
import { Renderer } from './render/renderer.js';
import { CastleRenderer } from './render/castle-renderer.js';
import { Audio } from './ui/audio.js';
import { Interface } from './ui/interface.js';
import { CastleInterface } from './ui/castle-interface.js';
import { ZombieInterface } from './ui/zombie-interface.js';
import { ZombieRenderer } from './render/zombie-renderer.js';

const game=createGame();
game.api.returnToTitle();
window.__game=game;
const canvas=document.getElementById('battlefield'),castleCanvas=document.getElementById('castle-canvas'),audio=new Audio();
const castleUi=new CastleInterface(game,castleCanvas,audio),castleRenderer=new CastleRenderer(castleCanvas,audio);
const renderer=new Renderer(canvas,audio),ui=new Interface(game,canvas,audio);
const zombieCanvas=document.getElementById('zombie-canvas');
const zombieUi=new ZombieInterface(game,zombieCanvas,audio),zombieRenderer=new ZombieRenderer(zombieCanvas);
window.__castleUi=castleUi; // read-only harness surface: camera and tile hit-testing
window.__zombieUi=zombieUi;
let previous=performance.now(),accumulator=0;
function frame(now){
  const elapsed=Math.min(.1,Math.max(0,(now-previous)/1000));previous=now;accumulator=Math.min(accumulator+elapsed,SIM_DT*6);
  if(game.state.stageId!=='zombie'&&!game.state.scoutReport)game.api.advancePrep(elapsed);
  // Castle settlement clock: runs in preparation unless a report or card is open.
  const econ=game.state.castle?.economy;
  if(econ&&game.state.phase==='prep'&&!game.state.scoutReport&&!castleUi.modalOpen&&econ.speed>0)game.api.stepSettlement(elapsed*econ.speed);
  while(accumulator>=SIM_DT){
    const state=game.state;
    if(state.phase==='siege'&&state.speed>0)for(let i=0;i<state.speed&&game.state.phase==='siege';i++)game.api.tick();
    accumulator-=SIM_DT;
  }
  // Castle Builder has its own screen, camera and controls; other modes are untouched.
  if(game.state.stageId==='zombie'&&game.state.phase!=='title'){
    castleUi.update(elapsed,castleRenderer.effects);zombieUi.update(elapsed);
    document.getElementById('classic-app').hidden=true;
    zombieRenderer.draw(game.state,zombieUi,elapsed);
  }else{
    zombieUi.update(elapsed);
    if(game.state.castle&&game.state.phase!=='title'){castleRenderer.draw(game.state,castleUi,elapsed);castleUi.update(elapsed,castleRenderer.effects);}
    else{castleUi.update(elapsed,castleRenderer.effects);renderer.draw(game.state,ui,elapsed);ui.update(elapsed,renderer.effects);}
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
