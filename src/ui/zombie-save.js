import { createGame } from '../sim/campaign.js';

const KEY='canyonKeep.zombie.v1';
let checkedText, accepted=false;

// Validate through the frozen loader in an isolated game, never replacing the
// title's live state. Cache by stored text so title refreshes don't rebuild it.
export const zombieSave={
  load(){try{return globalThis.localStorage?.getItem(KEY)??null;}catch{return null;}},
  save(text){
    if(typeof text!=='string') return false;
    try{if(!globalThis.localStorage)return false;globalThis.localStorage.setItem(KEY,text);return true;}catch{return false;}
  },
  valid(){
    const text=this.load();
    if(text!==checkedText){
      checkedText=text;accepted=false;
      if(text){try{accepted=createGame({stage:'zombie'}).api.zombie.loadZombie(text).ok===true;}catch{}}
    }
    return accepted;
  },
};
