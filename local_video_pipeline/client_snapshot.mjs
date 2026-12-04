// Browser summaries must not repeatedly transfer thousands of tracking points.
// Native worker state and exported histories retain their complete data.
export function compactForClient(value){
 if(Array.isArray(value))return value.map(compactForClient);
 if(!value||typeof value!=='object')return value;
 const result={};for(const [key,item]of Object.entries(value)){
  if(key==='points'&&Array.isArray(item)&&item.length>8){result.pointCount=item.length;result.pointsPreview=[item[0],item.at(-1)];result.points=[];}
  else result[key]=compactForClient(item);
 }return result;
}
