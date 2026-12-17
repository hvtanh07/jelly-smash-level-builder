import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import {newGame,step,ammoFor,pickTarget,useBooster,simulate,findGroups,available,trySwap,spawnWeights} from '../src/engine.js';
import {normalize,check,tally} from '../src/format.js';

const demo=JSON.parse(fs.readFileSync(new URL('./fixtures/level_demo.json',import.meta.url),'utf8'));
/* a small level: 4 columns, 3 rows, plain 6×6 board */
function mini(o={}){return normalize({...demo,Colors:'RBGY',WallRows:['RRBB','GGYY','RBGY'],WallHp:['1111','1111','1111'],
  BoardWidth:6,BoardHeight:6,BoardRows:Array(6).fill('......'),BoardElements:Array(6).fill('......'),TrayBottles:[],SlotLocks:'00000',...o});}
const run=(G,t)=>{for(let i=0;i<t*60;i++)step(G,1/60);};
const settle=G=>{run(G,1);G.events.length=0;};
const land=(G,color,ammo)=>G.flights.push({color,ammo,n:3,t:0,dur:0,at:{r:0,c:0}});

describe('rules',()=>{
  it('ammo = 2n - 3',()=>{expect([3,4,5,10].map(ammoFor)).toEqual([3,5,7,17]);});
  it('starts with no match on the board',()=>{
    for(let s=1;s<20;s++){const G=newGame(demo,{seed:s});settle(G);expect(findGroups(G)).toEqual([]);expect(G.state).toBe('idle');}
  });
  it('aims at the lowest front ant of its color, left to right',()=>{
    const G=newGame(mini(),{seed:1});
    expect(pickTarget(G,'R')).toMatchObject({r:2,c:0});
    expect(pickTarget(G,'G')).toMatchObject({r:2,c:2});
    expect(pickTarget(G,'Y')).toMatchObject({r:2,c:3});
  });
  it('queens take any color',()=>{
    const lv=mini({WallRows:['RRBB','QQYY','QQGY'],WallHp:['1111','1111','1131']});
    const G=newGame(lv,{seed:1});
    expect(G.ants.find(a=>a.queen).hp).toBe(demo.QueenHp);
    expect(pickTarget(G,'B').queen).toBe(true);
    expect(available(G,'G')).toBe(3+demo.QueenHp);
  });
  it('key rule: 1 key cube while a slot is locked; clearing it opens the lowest lock, then a new key appears',()=>{
    const G=newGame(mini({SlotLocks:'00021'}),{seed:3});settle(G);
    const keys=()=>G.cells.flat().filter(x=>x&&x.kind==='cube'&&x.key);
    expect(keys().length).toBe(1);
    for(let i=0;i<3;i++){
      expect(keys().length).toBe(1);
      const at=G.cells.flatMap((row,r)=>row.map((x,c)=>x&&x.key?[r,c]:null)).find(Boolean);
      G.cells.forEach((row,r)=>row.forEach((x,c)=>{x.color='RBGY'[(r*2+c)%4];}));   // no line anywhere
      const c=Math.min(at[1],3),k=G.cells[at[0]][at[1]].color;
      for(let x=c;x<c+3;x++)G.cells[at[0]][x].color=k;
      G.state='fall';G.timer=0;G.initialFall=false;settle(G);for(let t=0;t<600&&G.state!=='idle';t++)step(G,1/60);
    }
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,0,0]);
    expect(keys().length).toBe(0);
    expect(G.stats.keys).toBe(3);
  });
  it('key rule: a cannon entering a slot no longer counts a lock down',()=>{
    const G=newGame(mini({SlotLocks:'00012'}),{seed:1});settle(G);G.wy=-5;
    land(G,'R',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,1,2]);
  });
  it('locked slots count down for each cannon that enters a slot',()=>{
    const G=newGame(mini({SlotLocks:'00012'}),{seed:1,keys:false});settle(G);G.wy=-5;
    land(G,'R',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,0,1]);
    land(G,'B',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,0,0]);
  });
  it('a color lock counts down only for matches of its color',()=>{
    const G=newGame(mini({SlotLocks:'00012',SlotLockColors:'...BR'}),{seed:1,keys:false});settle(G);G.wy=-5;
    land(G,'G',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,1,2]);
    land(G,'R',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,1,1]);
    land(G,'B',3);step(G,1/60);land(G,'R',3);step(G,1/60);
    expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,0,0]);
  });
  it('a color lock still counts a match whose cannon is lost',()=>{
    const G=newGame(mini({SlotCount:2,SlotLocks:'02',SlotLockColors:'.B'}),{seed:1,keys:false});settle(G);G.wy=-5;
    land(G,'R',3);step(G,1/60);land(G,'B',3);step(G,1/60);   // slot 1 holds red, so the blue cannon is lost
    expect(G.stats.lost).toBe(1);
    expect(G.slots[1].lock).toBe(1);
  });
  it('a cannon of a color already in the slots merges into it at once',()=>{
    const G=newGame(mini({WallRows:['RRRR','RRRR','RRRR']}),{seed:1});settle(G);G.wy=-5;   // wall out of view: cannons wait
    land(G,'R',3);step(G,1/60);land(G,'R',4);step(G,1/60);
    expect(G.slots.filter(s=>s.cannon).length).toBe(1);
    expect(G.slots[0].cannon.ammo).toBe(7);
  });
  it('full slots lose the new cannon',()=>{
    const G=newGame(mini({SlotCount:2,SlotLocks:'00'}),{seed:1});settle(G);G.wy=-5;
    land(G,'R',3);land(G,'B',3);land(G,'G',3);step(G,1/60);
    expect(G.stats.lost).toBe(1);
  });
  it('full slots still merge a cannon of a color already in the slots',()=>{
    const G=newGame(mini({SlotCount:2,SlotLocks:'00'}),{seed:1});settle(G);G.wy=-5;
    land(G,'R',3);step(G,1/60);land(G,'B',3);step(G,1/60);land(G,'R',5);step(G,1/60);
    expect(G.stats.lost).toBe(0);
    expect(G.slots.map(s=>s.cannon&&s.cannon.ammo)).toEqual([8,3]);
  });
  it('chocoStarves: cells below a chocolate get no new cubes',()=>{
    for(const starve of [true,false]){
      const G=newGame(mini({BoardElements:['......','......','999999','......','......','......']}),{seed:3,chocoStarves:starve});settle(G);G.wy=-5;
      const cols='BGYBGY';for(let r=3;r<6;r++)for(let c=0;c<6;c++)G.cells[r][c].color=cols[(c+r)%6];
      ['R','R','G','R'].forEach((k,c)=>{G.cells[5][c].color=k;});
      expect(trySwap(G,[5,2],[5,3])).toBeTruthy();run(G,3);
      const empty=[3,4,5].flatMap(r=>G.cells[r]).filter(x=>x.kind==='empty').length;
      if(starve)expect(empty).toBeGreaterThanOrEqual(3);else expect(empty).toBe(0);
    }
  });
  it('chocoStarves: cells below a hole get cubes that slide in diagonally from the next column',()=>{
    const G=newGame(mini({BoardRows:['#.....','......','#.####','......','......','......']}),{seed:3,chocoStarves:true});settle(G);G.wy=-5;
    const cols='BGYBGY';for(let r=0;r<6;r++)for(let c=0;c<6;c++){const x=G.cells[r][c];if(x)x.color=cols[(c+r)%6];}
    ['R','R','G','R'].forEach((k,c)=>{G.cells[5][c].color=k;});
    expect(trySwap(G,[5,2],[5,3])).toBeTruthy();run(G,3);
    // cols 0-2 cleared: col 0 (top hole only) and col 1 refill from the top, col 2 (hole at row 2) is fed from col 1 diagonally
    expect([3,4,5].flatMap(r=>[0,1,2].map(c=>G.cells[r][c].kind))).not.toContain('empty');
  });
  it('RefillFromView: only the colors of the ants in view, no 4-color minimum',()=>{
    const rows=[...Array(20).fill('RRYY'),'BBGG','GGBB'],o={WallRows:rows,WallHp:rows.map(()=>'1111'),WallStartVisibleRows:2};
    const G=newGame(mini({...o,RefillFromView:1}),{seed:5});settle(G);
    expect([...spawnWeights(G).keys()].sort()).toEqual(['B','G']);
    const G2=newGame(mini(o),{seed:5});settle(G2);expect(spawnWeights(G2).size).toBeGreaterThanOrEqual(4);
  });
  it('RefillColors: new cubes only get the listed colors',()=>{
    const G=newGame(mini({RefillColors:'BY'}),{seed:5});settle(G);
    const w=spawnWeights(G);expect([...w.keys()].sort()).toEqual(['B','Y']);
    const G2=newGame(mini({}),{seed:5});settle(G2);expect(spawnWeights(G2).size).toBeGreaterThanOrEqual(4);
  });
  it('an Armored Ant takes HP shots',()=>{
    const G=newGame(mini({WallHp:['1111','1111','3111']}),{seed:1});settle(G);
    land(G,'R',3);run(G,2);
    const a=G.ants.find(a=>a.r===2&&a.c===0);
    expect(a.alive).toBe(false);
    expect(G.ants.find(a=>a.r===0&&a.c===0).alive).toBe(true);
  });
  it('Hand fires the fullest cannon at any ant of its color',()=>{
    const G=newGame(mini(),{seed:1});settle(G);G.wy=-5;
    land(G,'R',5);step(G,1/60);
    expect(useBooster(G,'hand')).toBe(true);
    G.wy=-5;run(G,1);
    expect(G.ants.filter(a=>a.color==='R'&&a.alive).length).toBe(0);
    expect(G.slots.every(s=>!s.cannon)).toBe(true);
  });
  it('the same seed plays the same game',()=>{
    expect(simulate(demo,{seed:7,maxTime:60})).toEqual(simulate(demo,{seed:7,maxTime:60}));
  });
  it('a slow small level can be won',()=>{
    expect(simulate(mini({WallDescentPerSecond:0.02}),{seed:3,maxTime:300}).result).toBe('win');
  });
});

describe('chocolate HP and start colors',()=>{
  it('reads the chocolate HP digit and the start color under it',()=>{
    const G=newGame(demo,{seed:1});
    expect(G.cells[3][5]).toMatchObject({kind:'choco',layers:6,color:'B'});
    expect(G.cells[3][6]).toMatchObject({kind:'choco',layers:3});
  });
  it('a color letter in BoardRows fixes the start color of that cube',()=>{
    const rows=Array(6).fill('......');rows[0]='RR.B..';
    for(let s=1;s<10;s++){const G=newGame(mini({BoardRows:rows}),{seed:s});
      expect(G.cells[0][0].color).toBe('R');expect(G.cells[0][1].color).toBe('R');expect(G.cells[0][3].color).toBe('B');}
  });
});

describe('fixed start cubes',()=>{
  it('random cubes never complete a line with fixed cubes at the start',()=>{
    const rows=Array(6).fill('......');rows[2]='.RR.RR';rows[3]='B.B.B.';
    for(let s=1;s<40;s++){const G=newGame(mini({BoardRows:rows}),{seed:s});
      expect(findGroups(G)).toEqual([]);
      expect([G.cells[2][1].color,G.cells[2][2].color,G.cells[3][0].color]).toEqual(['R','R','B']);}
  });
});

describe('SlotLocks with commas',()=>{
  it('reads locks of 10 or more',()=>{const G=newGame(mini({SlotLocks:'0,0,0,2,10'}),{seed:1});expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,2,10]);});
  it('passes the check and counts both locks',()=>{const lv=normalize(mini({SlotLocks:'0,0,0,2,10'}));expect(check(lv).filter(i=>i.lvl==='bad').map(i=>i.t).filter(t=>/Slot/.test(t))).toEqual([]);expect(tally(lv).locks).toBe(2);});
  it('flags a wrong count',()=>{const lv=normalize(mini({SlotLocks:'0,2,10'}));expect(check(lv).some(i=>i.lvl==='bad'&&/SlotLocks has 3 values/.test(i.t))).toBe(true);});
});
describe('empty SlotLocks',()=>{
  it('opens every slot',()=>{const G=newGame(mini({SlotLocks:''}),{seed:1});expect(G.slots.map(s=>s.lock)).toEqual([0,0,0,0,0]);});
});

describe('special matches (GDD 1.2) and board clears',()=>{
  // a level whose board we paint by hand: 3 colors that never line up on their own
  const paint=(G,rows)=>rows.forEach((row,r)=>[...row].forEach((k,c)=>{G.cells[r][c]={kind:'cube',color:k};}));
  const base=['BGYBGY','GYBGYB','YBGYBG','BGYBGY','GYBGYB','YBGYBG'];
  const big=()=>mini({WallRows:Array(6).fill('RBGYRBGY'),WallHp:Array(6).fill('11111111'),LoseDepthCells:12});
  const setup=(rows,o={})=>{const G=newGame(big(),{seed:5,...o});settle(G);G.wy=6;paint(G,rows);return G;};
  it('shapes: line 3 cannon, straight 4 pierce, straight 5 rainbow, T/L blast',async()=>{
    const {shapeOf}=await import('../src/engine.js');
    expect(shapeOf([[0,0],[0,1],[0,2]]).kind).toBe(null);
    expect(shapeOf([[0,0],[0,1],[0,2],[0,3]])).toEqual({kind:'pierce',dir:'h'});
    expect(shapeOf([[0,0],[1,0],[2,0],[3,0]])).toEqual({kind:'pierce',dir:'v'});
    expect(shapeOf([[0,0],[0,1],[0,2],[0,3],[0,4]]).kind).toBe('rainbow');
    expect(shapeOf([[0,0],[0,1],[0,2],[1,1],[2,1]]).kind).toBe('blast');
  });
  it('horizontal straight 4: Piercing Bombs + clears its board row',()=>{
    const G=setup(['RRYRGY',...base.slice(1)]);G.cells[1][2].color='R';   // swap brings R into row 0: R R R R G Y
    expect(trySwap(G,[0,2],[1,2])).toBeTruthy();
    for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.specials.pierce).toBe(1);
    expect(G.stats.cleared).toBe(2);           // the 2 other cubes in row 0
    expect(G.shots.length).toBe(3);            // 1 bomb x 3 ants
    expect(G.slots.every(s=>!s.cannon)&&G.flights.length===0).toBe(true);
  });
  it('vertical straight 4 clears its column',()=>{
    const G=setup(base);[0,1,3].forEach(r=>G.cells[r][4].color='R');G.cells[2][4].color='B';G.cells[2][5].color='R';
    expect(trySwap(G,[2,4],[2,5])).toBeTruthy();
    for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.specials.pierce).toBe(1);
    expect(G.stats.cleared).toBe(2);           // rows 4 and 5 of column 4
  });
  it('T shape: Blast Bomb + clears 1 row and 1 column through the center',()=>{
    const G=setup(base,{swapOnlySpecials:false});[[0,1],[0,2],[0,3],[1,2],[2,2]].forEach(([r,c])=>G.cells[r][c].color='R');
    G.state='fall';G.timer=0;step(G,1/60);     // cascade path: no swap, center = T crossing (0,2)
    for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.specials.blast).toBe(1);
    expect(G.stats.cleared).toBe(3+3);         // row 0: cols 0,4,5 ; column 2: rows 3,4,5
  });
  it('straight 5: Rainbow Cannon with n ammo, hits any color, never merges; clears 5x5',()=>{
    const G=setup(base,{swapOnlySpecials:false});for(let c=0;c<5;c++)G.cells[2][c].color='R';
    G.state='fall';G.timer=0;step(G,1/60);
    for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.specials.rainbow).toBe(1);
    expect(G.stats.cleared).toBe(4*5);         // rows 0..4 x cols 0..4 minus the line
    G.wy=-50;for(let i=0;i<60;i++)step(G,1/60);
    const k=G.slots.find(s=>s.cannon);expect(k.cannon.special).toBe('rainbow');expect(k.cannon.ammo).toBe(5);
    land(G,'R',3);step(G,1/60);
    expect(G.slots.filter(s=>s.cannon).length).toBe(2);
    G.wy=6;for(let i=0;i<30;i++)step(G,1/60);
    expect(G.stats.shots).toBeGreaterThan(0);
  });
  it('a cascade line of 5 makes a plain cannon when only swaps make specials (default)',()=>{
    const G=setup(base);for(let c=0;c<5;c++)G.cells[2][c].color='R';
    G.state='fall';G.timer=0;step(G,1/60);
    for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.specials.rainbow).toBe(0);expect(G.stats.cleared).toBe(0);
    expect(G.flights.length).toBe(1);expect(G.flights[0]).toMatchObject({color:'R',ammo:7});
  });
  it('board clear can be turned off',()=>{
    const G=newGame(big(),{seed:5,boardClear:false,swapOnlySpecials:false});settle(G);G.wy=6;paint(G,base);for(let c=0;c<5;c++)G.cells[2][c].color='R';
    G.state='fall';G.timer=0;step(G,1/60);for(let i=0;i<200&&G.state!=='fall';i++)step(G,1/60);
    expect(G.stats.cleared).toBe(0);
  });
  it('bot still plays levels with specials',()=>{
    const r=simulate(demo,{seed:3});expect(['win','lose','timeout']).toContain(r.result);
  });
});
