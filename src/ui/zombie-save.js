import { createGame } from '../sim/campaign.js';
import { campaignStage, siegeTitle } from '../sim/zombie/progression.js';

const KEY='canyonKeep.zombie.v1';
let checkedText, continueLabel=null, retiredMessage='';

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
  retiredMessage(){
    this.continueLabel();
    return retiredMessage;
  },
  continueLabel(){
    const text=this.load();
    if(text!==checkedText){
      checkedText=text;continueLabel=null;retiredMessage='';
      if(text){
        try{
          const game=createGame({stage:'zombie'});
          const result=game.api.zombie.loadZombie(text);
          if(result.reason==='This Survival save predates the city update'||result.reason==='This Survival save predates the multi-storey update') retiredMessage=result.reason;
          if(result.ok){
            const s=game.state;
            continueLabel=s.zombie.player?'Continue · Survival':campaignStage(s)==='endless'?`Continue · ${siegeTitle(s)}`:'Continue';
          }
        }catch{}
      }
    }
    return continueLabel;
  },
};
