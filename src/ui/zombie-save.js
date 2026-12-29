import { createGame } from '../sim/campaign.js';
import { campaignStage, siegeTitle } from '../sim/zombie/progression.js';

const KEY='canyonKeep.zombie.v1';
let checkedText, continueLabel=null;

// Validate through the frozen loader in an isolated game, never replacing the
// title's live state. Cache by stored text so title refreshes don't rebuild it.
export const zombieSave={
  load(){try{return globalThis.localStorage?.getItem(KEY)??null;}catch{return null;}},
  save(text){
    if(typeof text!=='string') return false;
    try{if(!globalThis.localStorage)return false;globalThis.localStorage.setItem(KEY,text);return true;}catch{return false;}
  },
  valid(){
    return this.continueLabel()!==null;
  },
  continueLabel(){
    const text=this.load();
    if(text!==checkedText){
      checkedText=text;continueLabel=null;
      if(text){
        try{
          const game=createGame({stage:'zombie'});
          if(game.api.zombie.loadZombie(text).ok){
            const s=game.state;
            continueLabel=s.zombie.player?'Continue · Survival':campaignStage(s)==='endless'?`Continue · ${siegeTitle(s)}`:'Continue';
          }
        }catch{}
      }
    }
    return continueLabel;
  },
};
