import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculatePlan } from './capacity-budget.mjs';
const fixture = JSON.parse(readFileSync(new URL('./fixture.synthetic.json', import.meta.url), 'utf8'));
function checks(calc){
 const f=()=>JSON.parse(JSON.stringify(fixture));let count=0;
 const equal=(a,b,label)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(label+": "+JSON.stringify(a));count++};
 const rejects=(fn,label)=>{let ok=false;try{fn()}catch(e){ok=true}if(!ok)throw Error(label);count++};
 let p=f(),r=calc(p);equal(r.capacity.map(x=>x.gapMinutes),[240,120],"baseline gaps");equal([r.budget.uncommittedMinor,r.budget.forecastTotalMinor,r.budget.forecastVarianceMinor],[400000,1000000,200000],"baseline budget");equal(r.approvalGranted,false,"authority");
 p=f();p.jobs.push({id:"X",pool:"motion",remainingMinutes:360});equal(calc(p).capacity.map(x=>x.gapMinutes),[240,-240],"expedite overload");
 p=f();p.jobs[0].remainingMinutes=null;equal(calc(p).capacity[0].gapMinutes,null,"unknown demand");
 p=f();p.pools[0].availableMinutes=null;equal(calc(p).capacityIncomplete,true,"unknown capacity");
 p=f();p.jobs.push({id:"Y",pool:null,remainingMinutes:60});equal(calc(p).capacityIncomplete,true,"unknown assignment");
 p=f();p.budget.approvedMinor=null;equal([calc(p).budget.uncommittedMinor,calc(p).budget.forecastTotalMinor,calc(p).budget.forecastVarianceMinor],[null,1000000,null],"unknown approved");
 p=f();p.budget.forecastUncommittedMinor=null;equal([calc(p).budget.uncommittedMinor,calc(p).budget.forecastTotalMinor],[400000,null],"unknown forecast");
 p=f();p.nonOverlappingPools=false;rejects(()=>calc(p),"overlapping pools");
 p=f();p.pools[0].reservedMinutes=60;rejects(()=>calc(p),"double deduct");
 p=f();p.jobs.push(p.jobs[0]);rejects(()=>calc(p),"duplicate job");
 p=f();p.jobs[0].pool="unknown";rejects(()=>calc(p),"unrecognized pool");
 p=f();p.jobs[0].remainingMinutes=-1;rejects(()=>calc(p),"negative");
 p=f();p.jobs[0].remainingMinutes="1200";rejects(()=>calc(p),"no coercion");
 p=f();p.budget.commitmentsExcludeActual=false;rejects(()=>calc(p),"overlapping money");
 p=f();p.pools[1].reservedMinutes=1000;rejects(()=>calc(p),"negative capacity");
 p=f();delete p.jobs[0].remainingMinutes;rejects(()=>calc(p),"missing is not explicit null");
 p=f();p.jobs[0].remainingMinutes=Number.MAX_SAFE_INTEGER;p.jobs.push({id:"Z",pool:"graphic",remainingMinutes:1});rejects(()=>calc(p),"overflow");
 return count;
}
test('capacity and budget arithmetic, unknowns, invalid inputs and authority', () => { assert.equal(checks(calculatePlan), 19); });
