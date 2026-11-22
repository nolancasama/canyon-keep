import assert from 'node:assert/strict';
import { createGame } from '../src/sim/campaign.js';
import { CONFIG } from '../src/config.js';

// Mechanics tests use the sandbox castle (original rules: place the keep,
// gold only, instant construction). Settlement tests use settlementGame().
export function castleGame() {
  const game=createGame({stage:'castle',sandbox:true});
  return {game,api:game.api,get state(){return game.state;}};
}
export function settlementGame(options={}) {
  const game=createGame({stage:'castle',...options});
  return {game,api:game.api,get state(){return game.state;}};
}
// Runs the settlement clock in one-second steps; stops at the siege.
export function runDays(api,state,days) {
  const seconds=Math.round(days*CONFIG.castle.economy.daySeconds);
  for(let i=0;i<seconds&&state.phase==='prep';i++) api.stepSettlement(1);
}
export function ring(api,type,x0,y0,x1,y1) {
  for(const [a,b,c,d] of [[x0,y0,x1,y0],[x1,y0,x1,y1],[x1,y1,x0,y1],[x0,y1,x0,y0]]) api.placeLine(type,a,b,c,d);
}
// A modest, affordable castle used by several tests and the balance fixture.
export function standardCastle(api) {
  assert.ok(api.place('keep',30,30).ok);
  for(const [t,x,y] of [['armory',27,27],['depot',27,29],['barracks',33,27],['farm',33,33],['house',27,33]]) assert.ok(api.place(t,x,y).ok,t);
  ring(api,'wall',24,24,37,37);
  for(const [x,y] of [[29,25],[25,35],[36,30],[31,36]]) assert.ok(api.place('tower',x,y).ok);
  for(const [x,y] of [[25,30],[36,32]]) assert.ok(api.place('stairs',x,y).ok);
  api.recruit();
}
export function playSiege(api,state,limit=600) {
  assert.ok(api.startSiege().ok);
  while(state().phase==='siege'&&state().time<limit) {
    api.stepSeconds(1);
    api.rallyKeep();
    const oil=api.bestDevice('oil');if(oil) api.activateOil(oil.id);
    const holes=api.bestDevice('holes');if(holes) api.activateMurderHoles(holes.id);
  }
  return state().results;
}

