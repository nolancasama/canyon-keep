import { SIM_DT } from './config.js';
import { createGame } from './sim/campaign.js';
import { Renderer } from './render/renderer.js';
import { CastleRenderer } from './render/castle-renderer.js';
import { Audio } from './ui/audio.js';
import { Interface } from './ui/interface.js';
import { CastleInterface } from './ui/castle-interface.js';
import { ZombieInterface } from './ui/zombie-interface.js';
import { ZombiePerspective } from './ui/zombie-perspective.js';
import { ZombieRenderer } from './render/zombie-renderer.js';

const game=createGame();
game.api.returnToTitle();
window.__game=game;
const canvas=document.getElementById('battlefield'),castleCanvas=document.getElementById('castle-canvas'),audio=new Audio();
const castleUi=new CastleInterface(game,castleCanvas,audio),castleRenderer=new CastleRenderer(castleCanvas,audio);
const renderer=new Renderer(canvas,audio);
const zombieCanvas=document.getElementById('zombie-canvas');
const zombieUi=new ZombieInterface(game,zombieCanvas,audio),zombieRenderer=new ZombieRenderer(zombieCanvas);
const perspective=new ZombiePerspective(zombieUi);
zombieUi.perspective=perspective;
const ui=new Interface(game,canvas,audio,perspective);
window.__commander=perspective.harness;
window.__survival=perspective.survivalHarness;
window.__castleUi=castleUi; // read-only harness surface: camera and tile hit-testing
window.__zombieUi=zombieUi;

// A thrown frame must never stop the loop for good (the game would look
// frozen with no message). Each distinct error is logged once with its stack
// and shown in a dismissible banner; window.__frameErrors keeps them for
// harnesses. A simulation error pauses the battle instead of re-running a
// half-applied tick every frame; UI and rendering errors let play continue.
const frameErrors=window.__frameErrors=[];
function reportFrameError(where,error){
  const message=`${where}: ${error?.message??error}`,known=frameErrors.find(e=>e.message===message);
  if(known){known.count++;return;}
  frameErrors.push({message,where,stack:String(error?.stack??error),count:1,time:Date.now()});
  console.error(`[Canyon Keep] ${where} error`,error);
  let banner=document.getElementById('frame-error');
  if(!banner){
    banner=document.createElement('div');banner.id='frame-error';banner.className='frame-error';banner.setAttribute('role','alert');
    banner.addEventListener('click',e=>{if(e.target.closest('[data-dismiss]'))banner.hidden=true;});
    document.body.append(banner);
  }
  const paused=where==='simulation'?' The battle is paused.':'';
  banner.innerHTML=`<strong>Something went wrong (${where}).</strong> ${String(error?.message??error).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}.${paused} The game is still running; details are in the browser console. <button data-dismiss>Dismiss</button>`;
  banner.hidden=false;
}

let previous=performance.now(),accumulator=0;
function frame(now){
  requestAnimationFrame(frame);
  const elapsed=Math.min(.1,Math.max(0,(now-previous)/1000));previous=now;accumulator=Math.min(accumulator+elapsed,SIM_DT*6);
  try{
    {
    if(game.state.stageId!=='zombie'&&!game.state.scoutReport)game.api.advancePrep(elapsed);
    // Castle settlement clock: runs in preparation unless a report or card is open.
    const econ=game.state.castle?.economy;
    if(econ&&game.state.phase==='prep'&&!game.state.scoutReport&&!castleUi.modalOpen&&econ.speed>0)game.api.stepSettlement(elapsed*econ.speed);
    while(accumulator>=SIM_DT){
      const state=game.state;
      // The continuous Zombie Siege campaign (DESIGN_DECISIONS 2026-12-21): the
      // api holds it while any pause reason stands, so paused time is dropped.
      if(state.stageId==='zombie'){if(state.phase==='live')game.api.zombie.tick(SIM_DT);}
      else if(state.phase==='siege'&&state.speed>0)for(let i=0;i<state.speed&&game.state.phase==='siege';i++)game.api.tick();
      accumulator-=SIM_DT;
    }
    }
  }catch(error){
    accumulator=0;
    if(game.state.phase==='siege')game.state.speed=0;
    if(game.state.stageId==='zombie'&&game.state.phase==='live')game.api.zombie.setPauseReason('manual',true);
    reportFrameError('simulation',error);
  }
  try{
    // Castle Builder has its own screen, camera and controls; other modes are untouched.
    if(game.state.stageId==='zombie'&&game.state.phase!=='title'){
      castleUi.update(elapsed,castleRenderer.effects);zombieUi.update(elapsed);
      document.getElementById('classic-app').hidden=true;
      if(!perspective.draw(game.state,elapsed,accumulator/SIM_DT))zombieRenderer.draw(game.state,zombieUi,elapsed);
    }else{
      perspective.leaveCampaign();
      zombieUi.update(elapsed);
      if(game.state.castle&&game.state.phase!=='title'){castleRenderer.draw(game.state,castleUi,elapsed);castleUi.update(elapsed,castleRenderer.effects);}
      else{castleUi.update(elapsed,castleRenderer.effects);renderer.draw(game.state,ui,elapsed);ui.update(elapsed,renderer.effects);}
    }
  }catch(error){reportFrameError('interface',error);}
}
requestAnimationFrame(frame);
