// Foresight grid engine: cross-column formulas, structure, persistence and migration.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../assets/js/magicbox-engine.js';
const mem = () => { const data = new Map(); return { data, getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,String(v)) }; };

test('Excel-style references and safe formulas', () => {
  assert.equal(E.laneKey(26), 'AA');
  assert.equal(E.laneKey(18278), 'AAAA');
  assert.equal(E.laneIndex('AAAA'), 18278);
  assert.equal(E.parseRef('AAAA1000000').row, 1000000);
  assert.equal(E.toLatinDigits('۱۲۳٤٥'), '12345');
  assert.equal(E.isCommand('دستور ضرب محتوای یک در محتوای دو'), true);
  assert.equal(E.isCommand('دستور زبان'), true);
  assert.equal(E.isCommand('این متن درباره دستور زبان است'), false);
  assert.equal(E.spokenToFormula('ضرب محتوای شماره یک در محتوای شماره دو'), 'A1 * A2');
  assert.equal(E.spokenToFormula('جمع محتوای یک تا محتوای چهار'), 'SUM(A1:A4)');
  assert.equal(E.wantsLiveClock('ساعت لحظه‌ای'), true);
  assert.equal(E.evalFormula('(A1+B1)*2', {A1:1,B1:2}).value, 6);
  assert.equal(E.evalFormula('A1/0', {A1:1}).error, 'div0');
  assert.equal(E.isValidFormula('alert(1)'), false);
  assert.equal(E.isValidFormula('A1); window.location'), false);
});

test('dependency ordering, ranges, cross-column and cycles', () => {
  const lanes = [{id:'a',blocks:[{id:'a1',type:'text',value:'12'},{id:'a2',type:'text',value:'3'},{id:'a3',type:'formula',formula:'A1*A2'},{id:'a4',type:'text',value:'4'},{id:'a5',type:'formula',formula:'SUM(A1:A4)'}]}, {id:'b',blocks:[{id:'b1',type:'formula',formula:'A3+5'}]}];
  let g = E.evaluateGrid(lanes);
  assert.equal(g.values.A3,36); assert.equal(g.values.A5,55); assert.equal(g.values.B1,41);
  lanes[1].blocks[0].formula='A5+1'; lanes[0].blocks[4].formula='B1+1';
  g = E.evaluateGrid(lanes);
  assert.equal(g.results.A5.error,'cycle'); assert.equal(g.results.B1.error,'cycle');
  lanes[1].blocks[0].formula='C1+1';
  assert.equal(E.evaluateGrid(lanes).results.B1.error,'empty');
});

test('insert, move, delete and manual links follow cell identities', () => {
  let r = E.newRegion(); const lane = r.lanes[0]; const [a,b,c] = lane.blocks;
  r = E.addLane(r); const other = r.lanes[1].blocks[0];
  r = E.patchBlock(r, other.id, {type:'formula',formula:'A2+1'});
  r = E.addLink(r,a.id,other.id); assert.equal(r.links.length,1);
  r = E.addBlock(r,lane.id,a.id); assert.equal(E.findBlock(r,other.id).block.formula,'A3+1');
  r = E.moveBlock(r,b.id,-1); assert.equal(E.findBlock(r,other.id).block.formula,'A2+1');
  r = E.removeBlock(r,b.id); assert.equal(E.findBlock(r,other.id).block.formula,'#+1');
  r = E.removeBlock(r,a.id); assert.equal(r.links.length,0);
  r = E.removeLane(r,r.lanes[1].id); assert.equal(r.lanes.length,1);
  assert.ok(E.findBlock(r,c.id));
});

test('storage migration, invalid data, and no arbitrary 2000-cell/600-link truncation', () => {
  const store = mem();
  store.setItem(E.MAGICBOX_KEY, JSON.stringify({blocks:[{id:'x',type:'text',value:'2'},{id:'y',type:'formula',formula:'S1*2'}]}));
  let r = E.loadRegion(store); assert.equal(r.lanes[0].blocks[1].formula,'A1*2');
  assert.equal(E.evaluateGrid(r.lanes).values.A2,4);
  r = E.newRegion(); r.lanes[0] = E.newLane('large', 2002);
  r.links = r.lanes[0].blocks.slice(1, 602).map((b,i) => ({id:'k'+i,from:r.lanes[0].blocks[0].id,to:b.id}));
  assert.ok(E.saveRegion(store,r)); r=E.loadRegion(store);
  assert.equal(r.lanes[0].blocks.length,2002); assert.equal(r.links.length,601);
  assert.equal(store.data.has('aop.state.v1'),false);
  store.setItem(E.MAGICBOX_KEY,'{bad'); assert.equal(E.loadRegion(store).lanes[0].blocks.length,3);
});

test('AI plans are validated', () => {
  assert.equal(E.validateAiPlan({lanes:[{blocks:[{type:'formula',formula:'B1+A1'}]}]}).lanes.length,1);
  assert.equal(E.validateAiPlan({blocks:[{type:'formula',formula:'alert(1)'}]}).error,'formula');
  assert.equal(E.validateAiPlan({blocks:[{type:'script'}]}).error,'structure');
});

test('AI addressed fill is scoped, complete and atomic', () => {
  const r=E.resizeGrid(E.newRegion(),2,3);
  assert.deepEqual(E.targetRefs(r,'range',null,'A1:B2'),['A1','A2','B1','B2']);
  assert.deepEqual(E.targetRefs(r,'selected','B2'),['B2']);
  assert.equal(E.targetRefs(r,'all').length,6);
  assert.throws(()=>E.targetRefs(r,'range',null,'A1:C2'));
  const original=JSON.stringify(r),id=r.lanes[1].blocks[1].id;
  const next=E.applyCellFill(r,['B2'],{cells:[{ref:'B2',type:'text',value:'برنامهٔ من'}]});
  assert.equal(next.lanes[1].blocks[1].id,id);
  assert.equal(next.lanes[1].blocks[1].raw,'برنامهٔ من');
  assert.deepEqual(next.lanes[0],r.lanes[0]);
  for(const cells of [[],[{ref:'A1',type:'text',value:'bad'}],[{ref:'B2',type:'formula',formula:'alert(1)'}],[{ref:'B2',type:'formula',formula:'Z99+1'}],[{ref:'B2',type:'formula',formula:'SUM(A1:Z99)'}],[{ref:'B2',type:'formula',formula:'B2+1'}]])assert.throws(()=>E.applyCellFill(r,['B2'],{cells}));
  assert.throws(()=>E.applyCellFill(r,['A1','A2'],{cells:[{ref:'A1',type:'text',value:'x'},{ref:'A1',type:'text',value:'y'}]}));
  assert.equal(JSON.stringify(r),original);
  assert.equal(E.resizeGrid(r,3,4).lanes[0].blocks[0].id,r.lanes[0].blocks[0].id);
  assert.equal(E.resizeGrid(r,1,1).lanes.length,1);
  assert.equal(E.resizeGrid(r,0,3).lanes.length,0);
  assert.throws(()=>E.resizeGrid(r,-1,3));
  const messages=E.fillPrompt('برنامه بساز',r,['B2']);
  assert.deepEqual(JSON.parse(messages[1].content).targets,['B2']);
  assert.equal(JSON.parse(messages[1].content).context.length,2);
});

test('prompt-only plans preserve untouched cells and validate layout/topology atomically',()=>{
  const r=E.newRegion(), before=JSON.stringify(r);
  const plan=E.applyPromptPlan(r,{cells:[{ref:'A2',type:'text',value:'فقط این خانه'}]});
  assert.deepEqual(plan.region.lanes[0].blocks[0],r.lanes[0].blocks[0]);
  assert.equal(plan.region.lanes[0].blocks[1].raw,'فقط این خانه');
  const grown=E.applyPromptPlan(r,{grid:{columns:2,rows:4},layout:{width:340,height:180},cells:[{ref:'B4',type:'text',value:'تازه'}]});
  assert.equal(grown.region.lanes[1].blocks[3].raw,'تازه');assert.equal(grown.layout.width,340);
  assert.throws(()=>E.applyPromptPlan(r,{cells:[]}));
  assert.throws(()=>E.applyPromptPlan(r,{cells:[{ref:'Z1',type:'text',value:'x'}]}));
  assert.throws(()=>E.applyPromptPlan(r,{layout:{width:1,height:2},cells:[]}));
  assert.throws(()=>E.applyPromptPlan(r,{grid:{columns:2,rows:4},cells:[{ref:'B5',type:'text',value:'bad'}]}));
  assert.equal(JSON.stringify(r),before);
});

test('informal A-to-A10 prompt grows both corresponding translation columns',()=>{
  const instruction='ستون A تا A10 بشه سلام و سطون B متناظر با سطر های A ترجمه انگلیسی بشه';
  const r=E.newRegion(),cells=[];
  for(let row=1;row<=10;row++)cells.push({ref:'A'+row,type:'text',value:'سلام'},{ref:'B'+row,type:'text',value:'Hello'});
  const plan=E.applyPromptPlan(r,{cells},instruction);
  assert.deepEqual(E.promptExtent(instruction,r),{columns:2,rows:10});
  assert.equal(plan.region.lanes.length,2);
  assert.equal(plan.region.lanes[0].blocks.length,10);
  assert.equal(plan.region.lanes[1].blocks.length,10);
  assert(plan.region.lanes[0].blocks.every(b=>b.raw==='سلام'));
  assert(plan.region.lanes[1].blocks.every(b=>b.raw==='Hello'));
  assert.throws(()=>E.applyPromptPlan(r,{cells:[{ref:'C11',type:'text',value:'bad'}]},instruction));
  assert.equal(r.lanes[0].blocks.length,3);
  assert(E.promptRequest(instruction,r)[0].content.includes('all 20 individual cells'));
});

test('prompt formulas remain live across corresponding rows',()=>{
  const cells=[];for(let i=1;i<=10;i++)cells.push({ref:'A'+i,type:'text',value:String(i)},{ref:'B'+i,type:'text',value:'2'},{ref:'C'+i,type:'formula',formula:'A'+i+'*B'+i});
  const plan=E.applyPromptPlan(E.newRegion(),{cells},'ستون C تا C10 حاصل ضرب ستون A و ستون B هم ردیف');
  assert.equal(E.evaluateGrid(plan.region.lanes).values.C10,20);
  const next=E.patchBlock(plan.region,plan.region.lanes[0].blocks[9].id,{raw:'12',value:'12'});
  assert.equal(E.evaluateGrid(next.lanes).values.C10,24);
  assert(E.promptRequest('فرمول ضرب بنویس',next)[0].content.includes('NOT a precomputed text value'));
});

test('structural prompt deletion really removes cells and columns, persists empty, recovers',()=>{
  let r=E.resizeGrid(E.newRegion(),3,3);
  const id=r.lanes[0].blocks[2].id;
  r=E.applyPromptPlan(r,{cells:[],delete:{columns:['B'],cells:['A2']}}).region;
  assert.equal(r.lanes.length,2);assert.equal(r.lanes[0].blocks.length,2);assert.equal(r.lanes[0].blocks[1].id,id);
  assert.throws(()=>E.applyPromptPlan(r,{cells:[],delete:{cells:['Z999']}}));
  assert.throws(()=>E.applyPromptPlan(r,{cells:[],delete:{all:'yes'}}));
  r=E.applyPromptPlan(r,{cells:[],delete:{all:true}}).region;
  assert.equal(r.lanes.length,0);
  const storage=mem();E.saveRegion(storage,r);assert.equal(E.loadRegion(storage).lanes.length,0);
  assert.equal(E.addLane(r).lanes.length,1);
  r=E.applyPromptPlan(r,{grid:{columns:2,rows:2},cells:[{ref:'A1',type:'text',value:'برنامه'}]}).region;
  assert.equal(r.lanes.length,2);assert.equal(r.lanes[0].blocks[0].value,'برنامه');
  assert.equal(E.applyPromptPlan(r,{grid:{columns:0,rows:0},cells:[]}).region.lanes.length,0);
});

test('student tracker reserves row one, blank inputs and a weighted live remaining percent',()=>{
  const cells=[{ref:'A1',type:'formula',formula:'(SUM(B2:B5)-SUM(C2:C5))*100/SUM(B2:B5)'}];
  ['ریاضی','هندسه','فیزیک','شیمی'].forEach((v,i)=>cells.push({ref:'A'+(i+2),type:'text',value:v},{ref:'B'+(i+2),type:'text',value:''},{ref:'C'+(i+2),type:'text',value:''}));
  let r=E.applyPromptPlan(E.newRegion(),{grid:{columns:3,rows:5},cells},'همه چیز از سطر دوم، درس ها در ستون A و B و C خالی، A1 درصد باقی مانده').region;
  assert.equal(r.lanes[0].blocks[1].value,'ریاضی');
  for(const l of r.lanes.slice(1))assert(l.blocks.every(b=>!b.value&&!b.raw));
  assert.equal(E.evaluateGrid(r.lanes).results.A1.error,'div0');
  const set=(ref,value)=>{const p=E.parseRef(ref);r=E.patchBlock(r,r.lanes[p.col].blocks[p.row-1].id,{value,raw:value});};
  set('B2','100');assert.equal(E.evaluateGrid(r.lanes).values.A1,100);
  set('C2','25');assert.equal(E.evaluateGrid(r.lanes).values.A1,75);
  set('B3','300');set('C3','175');assert.equal(E.evaluateGrid(r.lanes).values.A1,50);
  set('C2','100');set('C3','300');assert.equal(E.evaluateGrid(r.lanes).values.A1,0);
  assert.equal(E.evalFormula('SUM(A1:A3)',{}).value,0);
  assert.equal(E.evalFormula('AVG(A1:A3)',{}).error,'empty');
});
