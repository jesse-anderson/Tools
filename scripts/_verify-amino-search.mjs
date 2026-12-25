import fs from 'node:fs';
const ROOT = process.argv[2];
const { rows: SEARCH_ROWS, groupSlugs: GROUP_SLUGS, columns: SEARCH_COLUMNS } = JSON.parse(fs.readFileSync(ROOT + '/js/amino_acid_lab/amino-acid-search.json', 'utf8'));
const { FOOD_GROUPS } = await import('file:///' + ROOT.replace(/\\/g,'/') + '/js/amino_acid_lab/amino-acid-foods.js');

// independent CSV read
function readCsv(p){const t=fs.readFileSync(p,'utf8');const rows=[];let f='',r=[],q=false;
for(let i=0;i<t.length;i++){const c=t[i];
 if(q){ if(c==='"'){ if(t[i+1]==='"'){f+='"';i++;} else q=false; } else f+=c; continue; }
 if(c==='"'){q=true;continue;} if(c===','){r.push(f);f='';continue;}
 if(c==='\n'){r.push(f);f='';rows.push(r);r=[];continue;} if(c==='\r')continue; f+=c;}
if(f!==''||r.length){r.push(f);rows.push(r);} const h=rows.shift();
return rows.filter(x=>x.length===h.length).map(x=>Object.fromEntries(h.map((k,j)=>[k,x[j]])));}
const foods = readCsv(ROOT + '/data/amino_acid_lab/foods.csv');

const fails=[];
if (SEARCH_ROWS.length !== foods.length) fails.push(`rows ${SEARCH_ROWS.length} != foods ${foods.length}`);
if (GROUP_SLUGS.length !== FOOD_GROUPS.length) fails.push('GROUP_SLUGS length != FOOD_GROUPS');
GROUP_SLUGS.forEach((s,i)=>{ if (s !== FOOD_GROUPS[i].slug) fails.push(`slug ${i} ${s} != ${FOOD_GROUPS[i].slug}`); });
if (SEARCH_COLUMNS.join() !== 'fdcId,description,groupIndex,proteinG') fails.push('columns: '+SEARCH_COLUMNS.join());

const byId = new Map(foods.map(f=>[Number(f.fdc_id), f]));
const slugTitle = new Map(FOOD_GROUPS.map(g=>[g.slug,g.title]));
const seen = new Set();
const perGroup = new Map();
for (const [id, desc, gi, protein] of SEARCH_ROWS) {
  const f = byId.get(id);
  if (!f) { fails.push(`id ${id} not in foods.csv`); continue; }
  if (seen.has(id)) fails.push(`duplicate id ${id}`);
  seen.add(id);
  if (desc !== f.description) fails.push(`${id} description differs`);
  if (protein !== Number(f.protein_g)) fails.push(`${id} protein ${protein} != ${f.protein_g}`);
  const slug = GROUP_SLUGS[gi];
  if (slugTitle.get(slug) !== f.food_group) fails.push(`${id} groupIndex ${gi} -> ${slug}, csv says ${f.food_group}`);
  perGroup.set(gi,(perGroup.get(gi)||0)+1);
}
for (const [i,g] of FOOD_GROUPS.entries()) {
  if ((perGroup.get(i)||0) !== g.count) fails.push(`group ${g.slug}: ${perGroup.get(i)||0} != count ${g.count}`);
}
console.log(`rows ${SEARCH_ROWS.length}  groups ${GROUP_SLUGS.length}  unique ids ${seen.size}`);
if (fails.length){ console.log(`\n${fails.length} problems:`); fails.slice(0,20).forEach(f=>console.log('  '+f)); process.exit(1); }
console.log('every row matches foods.csv');
