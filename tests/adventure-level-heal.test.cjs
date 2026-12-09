const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('adventure/game.js','utf8');
function level(hp,maxHp,xp,amount){
 const c={run:{level:1,xp,player:{currentHp:hp,maxHp,baseMaxHp:7,poisoned:true,cursedSlots:[1]}},addScore:()=>{}};vm.createContext(c);
 vm.runInContext(source.slice(source.indexOf('function xpNeeded('),source.indexOf('function gainExperience('))+source.slice(source.indexOf('function gainExperience(')).split('\n')[0],c);
 return {levels:c.gainExperience(amount),run:c.run};
}
test('each level restores exactly one HP, including multiple levels and previously full HP',()=>{
 for(const [hp,xp,amount,count]of [[2,1,1,1],[7,1,1,1],[2,0,5,2],[2,0,1,0]]){
  const r=level(hp,7,xp,amount);assert.equal(r.levels,count);assert.equal(r.run.player.currentHp,hp+count);assert.equal(r.run.player.maxHp,7+count);assert.equal(r.run.player.baseMaxHp,7);assert.equal(r.run.player.poisoned,true);assert.equal(r.run.player.cursedSlots[0],1);
 }
});
