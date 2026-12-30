import type { Course } from '../gameplay/activities/course.ts';

// The same centreline that positions the gates is fit into a wide race card.
export function routePreview(course:Course){
  const nodes=course.nodes.slice(12);
  let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
  for(const n of nodes){
    minX=Math.min(minX,n.x);minZ=Math.min(minZ,n.z);
    maxX=Math.max(maxX,n.x);maxZ=Math.max(maxZ,n.z);
  }
  const k=Math.min(388/Math.max(1,maxX-minX),88/Math.max(1,maxZ-minZ));
  const xy=(x:number,z:number)=>[Math.round(210+k*(x-(minX+maxX)/2)),Math.round(60+k*(z-(minZ+maxZ)/2))];
  const at=(i:number)=>xy(nodes[i].x,nodes[i].z);
  const points=[];
  for(let i=0;i<nodes.length-1;i+=Math.max(1,Math.floor(nodes.length/260)))points.push(at(i));
  const start=at(0),finish=at(nodes.length-1);points.push(finish);
  const line=points.join(' ');
  return `<svg class="preview" viewBox="0 0 420 120" role="img" aria-label="Course, start in gold and finish in white">
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="${line}" stroke="#081020" stroke-width="10"/>
      <polyline points="${line}" stroke="#66dafe" stroke-width="4"/>
    </g>
    <circle cx="${start[0]}" cy="${start[1]}" r="9" stroke="#111724" stroke-width="2" fill="#ffb842"/>
    <rect x="${finish[0]-5}" y="${finish[1]-5}" width="10" height="10" fill="white" stroke="#111724" stroke-width="2"/>
  </svg>`;
}
