import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCapture, timeMs, batchSql } from '../scripts/masters/import-core.mjs';
const table=(rows)=>`<table><tbody>${rows}</tbody></table>`;
const row=(time='29.41',link='/results/swim?s=123')=>`<tr><td>50 Free</td><td>35-39</td><td>1st</td><td>${link?`<a href="${link}">${time}</a>`:time}</td><td>400</td><td><a href="/results/meets/20240601TESTL/heat?event=1&amp;heat=2&amp;lane=3">2/3</a></td></tr>`;
const capture=()=>({schemaVersion:1,capturedAt:'2026-12-08T23:00:00Z',captures:[{url:'/results/meets/20240601TESTL/club/VS',text:'Velocity Swimming\nVS\nTest Meet\nJune 1, 2024 – June 2, 2024\nLCM\nBack to the meet\n1 swimmers · 1 individual swims · 0 relays\nTest Swimmer\nWomen 36\nFull meet results',links:[{name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST1'}],tables:[{html:table(row())}]}]});
test('normalizes exact VS representation with stable IDs, source age and meet date precision',()=>{
  const packet=normalizeCapture(capture()),r=packet.results[0];
  assert.equal(r.athlete.usmsId,'TEST1');assert.equal(r.id,'swim-123');assert.equal(r.timeMs,29410);
  assert.equal(r.event,'50_FR');assert.equal(r.ageGroup,'35-39');assert.equal(r.datePrecision,'meet');
  assert.equal(r.meet.endDate,'2024-06-02');assert.match(r.source.sha256,/^[a-f\d]{64}$/);
  assert.equal(packet.summary.athletes,1);
});
test('unsupported club pages and truncated result tables fail closed',()=>{
  const wrong=capture();wrong.captures[0].url=wrong.captures[0].url.replace('/VS','/UC35');assert.throws(()=>normalizeCapture(wrong),/exact supported club/);
  const missing=capture();missing.captures[0].tables=[];assert.throws(()=>normalizeCapture(missing),/count mismatch/);
});
test('WVM and WENM preserve exact source codes and verified club headings',()=>{
  for(const code of ['WVM','WENM']) {
    const input=capture(),c=input.captures[0];
    c.url=c.url.replace('/VS',`/${code}`);
    c.text=c.text.replace('Velocity Swimming\nVS',`Wenatchee Valley Masters\n${code}`);
    input.details=[{url:'/results/swim?s=123',tables:[`<table><tbody><tr><th>Club:</th><td>Wenatchee Valley Masters (${code})</td></tr></tbody></table>`]}];
    const packet=normalizeCapture(input),result=packet.results[0];
    assert.equal(result.clubCode,code);
    assert.equal(result.meet.sourceUrl,'https://www.usms.org/results/meets/20240601TESTL');
    assert.deepEqual(result.source.payload.clubHeader,{code,name:'Wenatchee Valley Masters',url:c.url});
    assert.deepEqual(packet.summary.clubCodes,{[code]:1});
    input.details[0].tables[0]=input.details[0].tables[0].replace(`(${code})`,'(VS)');
    assert.throws(()=>normalizeCapture(input),/Detail club mismatch/);
    input.details=[];
    c.text=c.text.replace('Wenatchee Valley Masters','Unrelated Masters');
    assert.throws(()=>normalizeCapture(input),/club heading mismatch/);
  }
});
test('Wenatchee relays keep their published team letter',()=>{
  const input=capture(),c=input.captures[0];
  c.url=c.url.replace('/VS','/WVM');
  c.text=c.text.replace('Velocity Swimming\nVS','Wenatchee Valley Masters\nWVM').replace('0 relays','1 relays');
  c.tables.push({html:table('<tr><td>Mixed 200 Free Relay 120-159</td><td></td><td>1</td><td><a href="/results/swim?s=456">2:01.02</a></td></tr>')});
  input.details=[{url:'/results/swim?s=456',tables:["<table><tbody><tr><th>Club:</th><td>WVM</td></tr><tr><th>Relay Team:</th><td>WVM 'C'Mixed 120-159</td></tr></tbody></table>"]}];
  const result=normalizeCapture(input).results[1];
  assert.equal(result.clubCode,'WVM');
  assert.equal(result.relayName,'C');
});
test('source Split badges retain a distinct split entry without changing the event or source evidence',()=>{
  const input=capture(),c=input.captures[0];
  c.tables[0].html=c.tables[0].html.replace('50 Free','800 Free<span class="ml-2">Split</span>');
  const packet=normalizeCapture(input),result=packet.results[0];
  assert.equal(result.event,'800_FR');
  assert.equal(result.split,true);
  assert.equal(result.id,'swim-123');
  assert.equal(result.timeMs,29410);
  assert.match(result.source.payload.rowHtml,/800 Free<span class="ml-2">Split<\/span>/);
  assert.equal(packet.summary.splitEntries,1);
  assert.equal(normalizeCapture(capture()).results[0].split,undefined);
  c.tables[0].html=c.tables[0].html.replace('<span class="ml-2">Split</span>','Split');
  assert.throws(()=>normalizeCapture(input),/Unsupported USMS event/);
});
test('same displayed name keeps each source swimmer age and category',()=>{
  const input=capture(),c=input.captures[0];
  c.text=c.text.replace('1 swimmers · 1 individual swims','2 swimmers · 2 individual swims')+'\nTest Swimmer\nMen/Open 62';
  c.links.push({name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST2'});
  c.tables.push({html:table(row('31.05','/results/swim?s=124').replace('35-39','60-64'))});
  const results=normalizeCapture(input).results;
  assert.deepEqual(results.map(r=>({id:r.athlete.usmsId,age:r.age,gender:r.gender,group:r.ageGroup})),[
    {id:'TEST1',age:36,gender:'F',group:'35-39'},
    {id:'TEST2',age:62,gender:'M',group:'60-64'},
  ]);
  assert.deepEqual(results.map(r=>r.source.payload.swimmerHeader),[
    {heading:'Test Swimmer',category:'Women 36',link:{name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST1'}},
    {heading:'Test Swimmer',category:'Men/Open 62',link:{name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST2'}},
  ]);
});
test('DQ has no ranking time and deterministic occurrence identity',()=>{
  const input=capture();input.captures[0].tables=[{html:table(row('DQ',null))}];
  const a=normalizeCapture(input).results[0];assert.equal(a.status,'DQ');assert.equal(a.timeMs,undefined);
  assert.equal(a.id,normalizeCapture(input).results[0].id);
  assert.deepEqual(a.source.payload.swimmerHeader,{
    heading:'Test Swimmer',category:'Women 36',link:{name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST1'},
  });
  assert.equal(a.source.url,'https://www.usms.org/results/meets/20240601TESTL/club/VS');
});
test('relay gender, lineup IDs and combined age group stay separate from individuals',()=>{
  const input=capture(),c=input.captures[0];c.text=c.text.replace('0 relays','1 relays');
  c.tables.push({html:table('<tr><td>Mixed 200 Free Relay 120-159</td><td>'+['A','B','C','D'].map(id=>`<a href="/results/individual-results?SwimmerID=${id}">Person ${id}</a>`).join(', ')+'</td><td>1</td><td><a href="/results/swim?s=456">2:01.02</a></td></tr>')});
  const r=normalizeCapture(input).results[1];assert.equal(r.kind,'relay');assert.equal(r.gender,'X');assert.equal(r.event,'200_FR-R');
  assert.equal(r.ageGroup,'120-159');assert.deepEqual(r.members.map(m=>m.usmsId),['A','B','C','D']);assert.equal(r.timeMs,121020);
});
test('relay details accept exact VS club labels and preserve the published team letter',()=>{
  const input=capture(),c=input.captures[0];c.text=c.text.replace('0 relays','1 relays');
  c.tables.push({html:table('<tr><td>Mixed 200 Free Relay 120-159</td><td></td><td>1</td><td><a href="/results/swim?s=456">2:01.02</a></td></tr>')});
  for(const club of ['Velocity Swimming (VS)','VS']) {
    input.details=[{url:'/results/swim?s=456',tables:[`<table><tbody><tr><th>Club:</th><td>${club}</td></tr><tr><th>Relay Team:</th><td>VS 'B'Mixed 120-159</td></tr></tbody></table>`]}];
    assert.equal(normalizeCapture(input).results[1].relayName,'B');
  }
  input.details[0].tables[0]=input.details[0].tables[0].replace("VS 'B'","VS ''");
  assert.equal(normalizeCapture(input).results[1].relayName,'');
  input.details[0].tables[0]=input.details[0].tables[0].replace('<td>VS</td>','<td>UNAT</td>');
  assert.throws(()=>normalizeCapture(input),/Detail club mismatch/);
});
test('details cross-check club/time and preserve splits',()=>{
  const input=capture();input.details=[{url:'/results/swim?s=123',tables:['<table><tbody><tr><th>Club:</th><td>Velocity Swimming (VS)</td></tr><tr><th>Final Time:</th><td>29.41</td></tr></tbody></table>','<table><thead><tr><th>Distance</th><th>Cumulative</th><th>Split</th></tr></thead><tbody><tr><td>50</td><td>29.41</td><td>29.41</td></tr></tbody></table>']}];
  assert.deepEqual(normalizeCapture(input).results[0].splits,[{distance:50,cumulativeMs:29410,lapMs:29410}]);
  input.details[0].tables[0]=input.details[0].tables[0].replace('29.41','29.42');assert.throws(()=>normalizeCapture(input),/time mismatch/);
});
test('inconsistent published splits are omitted with source evidence and an occurrence warning',()=>{
  const splitTable=marks=>'<table><thead><tr><th>Distance</th><th>Cumulative</th><th>Split</th></tr></thead><tbody>'+marks.map(([distance,time])=>`<tr><td>${distance}</td><td>${time}</td><td>--</td></tr>`).join('')+'</tbody></table>';
  for(const marks of [
    [[25,'14.00'],[25,'20.00']], // Duplicate distance.
    [[30,'14.00'],[25,'20.00']], // Reversed distance.
    [[25,'14.00'],[50,'13.00']], // Reversed elapsed time.
    [[25,'14.00'],[50,'14.00']], // Flat elapsed time.
    [[100,'29.41']], // Past the event distance.
    [[25,'29.42']], // Slower than the final result.
    [[50,'29.40']], // Terminal split disagrees with the final result.
    [[25,'NT']], // Unparseable cumulative mark.
  ]) {
    const input=capture(),html=splitTable(marks);
    input.details=[{url:'/results/swim?s=123',tables:[html]}];
    const packet=normalizeCapture(input),result=packet.results[0];
    assert.equal(result.timeMs,29410);
    assert.deepEqual(result.splits,[]);
    assert.deepEqual(result.source.payload.detail.tables,[html]);
    assert.match(result.source.payload.splitIssue,/Inconsistent published splits omitted/);
    assert.deepEqual(packet.warnings,['swim-123: Inconsistent published splits omitted; raw detail retained.']);
  }
  const partial=capture();
  partial.details=[{url:'/results/swim?s=123',tables:[splitTable([[25,'14.00']])]}];
  assert.deepEqual(normalizeCapture(partial).results[0].splits,[{distance:25,cumulativeMs:14000}]);
  assert.deepEqual(normalizeCapture(partial).warnings,[]);
});
test('SQL export quotes data as hex and owner identity is validated',()=>{
  const r=normalizeCapture(capture()).results;
  assert.throws(()=>batchSql(r,"');commit;--"),/UUID/);
  const sql=batchSql(r,'11111111-1111-1111-1111-111111111111');assert.match(sql,/set local role authenticated/);assert.match(sql,/decode\('[a-f\d]+','hex'\)/);
});
test('time parser keeps hundredths exact and rejects unsupported source notation',()=>{
  assert.equal(timeMs('13:02.09'),782090);assert.throws(()=>timeMs('NT'),/Invalid/);
});
