function quantity(value,label){
  if(value===null)return null;
  if(!Number.isSafeInteger(value)||value<0)throw new TypeError(label+" must be a nonnegative safe integer or null");
  return value;
}

function sum(values){
  if(values.some(v=>v===null))return null;
  let result=0;
  for(const v of values){result+=v;if(!Number.isSafeInteger(result))throw new RangeError("sum exceeds safe integer range")}
  return result;
}

function subtract(a,b){
  if(a===null||b===null)return null;
  const result=a-b;
  if(!Number.isSafeInteger(result))throw new RangeError("difference exceeds safe integer range");
  return result;
}

function calculatePlan(input){
  if(!input||typeof input!=="object"||!Array.isArray(input.pools)||!Array.isArray(input.jobs))throw new TypeError("pools and jobs are required arrays");
  if(typeof input.period!=="string"||!input.period.trim())throw new TypeError("one common period is required");
  if(input.nonOverlappingPools!==true)throw new TypeError("capacity pools must be confirmed non-overlapping; allocate shared person time once");
  const pools=new Map();
  for(const p of input.pools){
    if(!p||typeof p.id!=="string"||!p.id.trim()||pools.has(p.id))throw new TypeError("unique pool id required");
    let available;
    if(p.basis==="net"){
      if(Object.hasOwn(p,"grossMinutes")||Object.hasOwn(p,"reservedMinutes"))throw new TypeError("net capacity cannot also specify deductions");
      available=quantity(p.availableMinutes,p.id+" availableMinutes");
    }else if(p.basis==="gross"){
      if(Object.hasOwn(p,"availableMinutes"))throw new TypeError("gross capacity cannot also specify net capacity");
      const gross=quantity(p.grossMinutes,p.id+" grossMinutes"),reserved=quantity(p.reservedMinutes,p.id+" reservedMinutes");
      available=subtract(gross,reserved);
      if(available!==null&&available<0)throw new RangeError("deductions exceed gross capacity for "+p.id);
    }else throw new TypeError("capacity basis must be net or gross");
    pools.set(p.id,{pool:p.id,availableMinutes:available,work:[]});
  }
  const ids=new Set(), unknownAssignments=[];
  for(const j of input.jobs){
    if(!j||typeof j.id!=="string"||!j.id.trim()||ids.has(j.id))throw new TypeError("unique job allocation id required");
    ids.add(j.id);
    const minutes=quantity(j.remainingMinutes,j.id+" remainingMinutes");
    if(j.pool===null){unknownAssignments.push({id:j.id,remainingMinutes:minutes});continue}
    if(!pools.has(j.pool))throw new TypeError("unrecognized capacity pool for "+j.id);
    pools.get(j.pool).work.push(minutes);
  }
  const capacity=[...pools.values()].map(p=>{
    const demand=sum(p.work),gap=subtract(p.availableMinutes,demand);
    return {pool:p.pool,availableMinutes:p.availableMinutes,demandMinutes:demand,gapMinutes:gap,status:gap===null?"unknown":gap<0?"overload":gap===0?"full":"withinKnownCapacity"};
  });
  let budget=null;
  if(input.budget!==null&&input.budget!==undefined){
    const b=input.budget;
    if(typeof b!=="object"||typeof b.scope!=="string"||!b.scope.trim()||typeof b.currency!=="string"||!/^[A-Z]{3}$/.test(b.currency))throw new TypeError("budget scope and currency are required");
    if(b.commitmentsExcludeActual!==true||b.forecastExcludesActualAndCommitments!==true)throw new TypeError("confirm non-overlapping budget categories");
    const approved=quantity(b.approvedMinor,"approvedMinor"),actual=quantity(b.actualMinor,"actualMinor"),committed=quantity(b.outstandingMinor,"outstandingMinor"),forecast=quantity(b.forecastUncommittedMinor,"forecastUncommittedMinor");
    const uncommitted=subtract(approved,sum([actual,committed])),total=sum([actual,committed,forecast]);
    budget={scope:b.scope,currency:b.currency,approvedMinor:approved,actualMinor:actual,outstandingMinor:committed,forecastUncommittedMinor:forecast,uncommittedMinor:uncommitted,forecastTotalMinor:total,forecastVarianceMinor:subtract(approved,total)};
  }
  const incomplete=unknownAssignments.length>0||capacity.some(x=>x.gapMinutes===null);
  return {period:input.period,capacity,unknownAssignments,capacityIncomplete:incomplete,budget,approvalGranted:false};
}

export { calculatePlan };
