import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCapture, normalizeReviewedSubgroups, validatePacketResult, hash, timeMs, batchSql } from '../scripts/masters/import-core.mjs';
const table=(rows)=>`<table><tbody>${rows}</tbody></table>`;
const row=(time='29.41',link='/results/swim?s=123')=>`<tr><td>50 Free</td><td>35-39</td><td>1st</td><td>${link?`<a href="${link}">${time}</a>`:time}</td><td>400</td><td><a href="/results/meets/20240601TESTL/heat?event=1&amp;heat=2&amp;lane=3">2/3</a></td></tr>`;
const capture=()=>({schemaVersion:1,capturedAt:'2026-12-08T23:00:00Z',captures:[{url:'/results/meets/20240601TESTL/club/VS',text:'Velocity Swimming\nVS\nTest Meet\nJune 1, 2024 – June 2, 2024\nLCM\nBack to the meet\n1 swimmers · 1 individual swims · 0 relays\nTest Swimmer\nWomen 36\nFull meet results',links:[{name:'Test Swimmer',url:'/results/individual-results?SwimmerID=TEST1'}],tables:[{html:table(row())}]}]});
const subgroupFixture=()=>{
  const snapshot=capture(),c=snapshot.captures[0];
  c.url=c.url.replace('/VS','/HMS');c.text=c.text.replace('Velocity Swimming\nVS','Hydropower Masters Swim Club\nHMS');
  const sourcePdf='synthetic.pdf',document=Buffer.from('Synthetic PDF evidence fixture');
  const localResult={gender:'F',ageGroup:'35-39',event:'50 Free',course:'LCM',sourceClubToken:'WVM-12',localClubCode:'WVM',kind:'swim',name:'Swimmer, Test',age:36,timeText:'29.41'};
  const review={schemaVersion:1,reviewedAt:'2026-12-11T00:00:00Z',meetId:'20240601TESTL',sourceClubCode:'HMS',localClubCode:'WVM',localMeet:{startDate:'2024-06-01',endDate:'2024-06-02',course:'LCM'},unmatched:[],matched:[{
    localResult,reviewStatus:'visually-reviewed-exact-match',
    usmsResult:{meetId:'20240601TESTL',sourceClubCode:'HMS',kind:'swim',athlete:{usmsId:'TEST1'},html:row()},
    regionalEvidence:{sourcePdf,sourceUrl:'https://inlandnwmastersnew.org/results/synthetic.pdf',sourceSha256:hash(document.toString()),page:1,line:10,eventHeading:'Women 35-39 50 LC Meter Free',sourceLine:'WVM-12',contextBefore:['Women 35-39 50 LC Meter Free'],contextAfter:['36','Swimmer, Test','1','29.41']},
  }]};
  return {snapshot,review,documents:new Map([[sourcePdf,document]])};
};
const athleteSection=(name,category,id,tableIndices)=>({name,category,profileUrl:id?`/results/individual-results?SwimmerID=${id}`:null,
  headingHtml:`<div><h2>${id?`<a href="/results/individual-results?SwimmerID=${id}">${name}</a>`:name}</h2><p>${category}</p></div>`,tableIndices});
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
test('observed athlete sections preserve table ownership across empty duplicate headings',()=>{
  const input=capture(),c=input.captures[0];
  c.text=c.text.replace('1 swimmers','2 swimmers');
  c.athleteSections=[athleteSection('Test Swimmer','Men/Open 62','TEST2',[]),athleteSection('Test Swimmer','Women 36','TEST1',[0])];
  const result=normalizeCapture(input).results[0];
  assert.equal(result.athlete.usmsId,'TEST1');assert.equal(result.age,36);assert.equal(result.gender,'F');
  assert.deepEqual(result.source.payload.swimmerHeader.tableIndices,[0]);
  c.athleteSections[0].tableIndices=[0];
  assert.throws(()=>normalizeCapture(input),/one unambiguous athlete section/);
  c.athleteSections[0].tableIndices=[];c.athleteSections[1].tableIndices=[];
  assert.throws(()=>normalizeCapture(input),/Invalid relay event/);
});
test('athlete section metadata and global profile origin are verified against captured headings',()=>{
  const input=capture(),c=input.captures[0];
  c.athleteSections=[athleteSection('Test Swimmer','Women 36','TEST1',[0])];
  c.athleteSections[0].category='Women 37';
  assert.throws(()=>normalizeCapture(input),/metadata disagrees/);
  c.athleteSections[0].category='Women 36';
  c.athleteSections[0].profileUrl='https://example.com/results/individual-results?SwimmerID=TEST1';
  c.athleteSections[0].headingHtml=c.athleteSections[0].headingHtml.replace('href="/results','href="https://example.com/results');
  assert.throws(()=>normalizeCapture(input),/Missing stable USMS swimmer ID/);
});
test('only unselected umbrella rows may retain missing global swimmer IDs',()=>{
  const {snapshot,review,documents}=subgroupFixture(),c=snapshot.captures[0];
  c.text=c.text.replace('1 swimmers · 1 individual swims','2 swimmers · 2 individual swims');
  c.tables.push({html:table(row('31.05','/results/swim?s=124'))});
  c.athleteSections=[athleteSection('Test Swimmer','Women 36','TEST1',[0]),athleteSection('Held Swimmer','Women 36',null,[1])];
  assert.deepEqual(normalizeReviewedSubgroups(snapshot,review,documents).coverage,{captured:2,selected:1,excluded:1,held:0});
  c.athleteSections[0]=athleteSection('Test Swimmer','Women 36',null,[0]);
  delete review.matched[0].usmsResult.athlete.usmsId;
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/actual global USMS swimmer IDs/);
  c.url=c.url.replace('/HMS','/WVM');c.text=c.text.replace('Hydropower Masters Swim Club\nHMS','Wenatchee Valley Masters\nWVM');
  assert.throws(()=>normalizeCapture(snapshot),/Missing stable USMS swimmer ID/);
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
test('reviewed subgroup selection preserves HMS and raw evidence while excluding unrelated source rows',()=>{
  const {snapshot,review,documents}=subgroupFixture(),c=snapshot.captures[0];
  assert.throws(()=>normalizeCapture(snapshot),/HMS requires/);
  c.text=c.text.replace('1 individual swims','2 individual swims');
  c.tables[0].html=table(row()+row('1:03.00','/results/swim?s=124').replace('50 Free','100 Free'));
  const packet=normalizeReviewedSubgroups(snapshot,review,documents),result=packet.results[0];
  assert.equal(result.clubCode,'HMS');assert.equal(result.subgroupCode,'WVM-12');assert.equal(result.id,'swim-123');
  assert.equal(result.source.payload.clubHeader.name,'Hydropower Masters Swim Club');
  assert.deepEqual(result.source.payload.subgroupReview.localCanonical,{kind:'swim',event:'50_FR',course:'LCM',gender:'F',ageGroup:'35-39',status:'OK',timeMs:29410,age:36,name:'test swimmer'});
  assert.deepEqual(packet.coverage,{captured:2,selected:1,excluded:1,held:0});
  validatePacketResult(result);
  assert.throws(()=>validatePacketResult({...result,timeMs:29000}),/subgroup attribution/);
  c.tables=[];assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/count mismatch/);
});
test('subgroup review rejects changed PDF evidence, pending review and duplicate held local matches',()=>{
  for(const mutate of [
    ({documents})=>documents.set('synthetic.pdf',Buffer.from('Changed file')),
    ({review})=>{review.matched[0].reviewStatus='pending';},
    ({review})=>{review.unmatched.push({localResult:{...review.matched[0].localResult}});},
    ({review})=>{review.matched[0].localResult.name='Other, Swimmer';},
    ({review})=>{review.matched[0].regionalEvidence.eventHeading='Women 35-39 100 LC Meter Free';},
    ({review})=>{review.localMeet.startDate='2024-06-02';},
  ]) {
    const fixture=subgroupFixture();mutate(fixture);
    assert.throws(()=>normalizeReviewedSubgroups(fixture.snapshot,fixture.review,fixture.documents));
  }
});
test('subgroup review rejects ambiguous USMS tuples even when one source ID is selected',()=>{
  const {snapshot,review,documents}=subgroupFixture(),c=snapshot.captures[0];
  c.text=c.text.replace('1 individual swims','2 individual swims');
  c.tables[0].html=table(row()+row('29.41','/results/swim?s=124'));
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/exactly one USMS/);
});
test('incomplete held identities conservatively block collisions and unresolved mentions block review',()=>{
  const {snapshot,review,documents}=subgroupFixture();
  review.unmatched.push({localResult:{kind:'relay',event:'200 Free Relay',course:'LCM',gender:'X',ageGroup:'120-159',timeText:'2:01.02',members:['Swimmer, Test W36']}});
  assert.equal(normalizeReviewedSubgroups(snapshot,review,documents).results.length,1);
  review.unmatched.push({localResult:{...review.matched[0].localResult,name:null,age:null}});
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/exactly one local row/);
  review.unmatched.pop();review.unresolvedMentions=[{page:1,line:30}];
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/Unresolved local source mentions/);
  review.unresolvedMentions=[];review.unmatched=[{localResult:{...review.matched[0].localResult,timeText:'29.41 (X)'}}];
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/exactly one local row/);
  review.unmatched[0].localResult.timeText='30.41 (X)';
  assert.equal(normalizeReviewedSubgroups(snapshot,review,documents).results.length,1);
});
test('reviewed historical layouts preserve combined rank, name, age and exact subgroup tokens',()=>{
  for(const token of ['Wenatchee Valley','Wenatchee Valley-35']) {
    const {snapshot,review,documents}=subgroupFixture(),match=review.matched[0];
    snapshot.captures[0].text=snapshot.captures[0].text.replace('Hydropower Masters Swim Club','Hydropower');
    match.localResult.sourceName='Test Swimmer';match.localResult.sourceClubToken=token;
    match.regionalEvidence.sourceLine=`36 ${token}`;
    match.regionalEvidence.contextAfter=['1 Test Swimmer','29.41'];
    match.regionalEvidence.eventHeading='#5A Women 35-39 50 LC Meter Freestyle Mixed';
    const result=normalizeReviewedSubgroups(snapshot,review,documents).results[0];
    assert.equal(result.subgroupCode,token);assert.equal(result.source.payload.clubHeader.name,'Hydropower');validatePacketResult(result);
    match.regionalEvidence.sourceLine=token;match.regionalEvidence.contextAfter=['1 Test Swimmer 36','29.41'];
    assert.equal(normalizeReviewedSubgroups(snapshot,review,documents).results.length,1);
    match.regionalEvidence.contextAfter=['1 Test Swimmer 37','29.41'];
    assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/complete matching fields/);
    match.regionalEvidence.sourceLine=`36 ${token} EXTRA`;
    assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/PDF evidence/);
  }
});
test('reviewed source names retain exact spelling and Mixed heat headings retain result gender',()=>{
  const {snapshot,review,documents}=subgroupFixture(),match=review.matched[0];
  match.localResult.sourceName='Test Swimmer';
  match.regionalEvidence.contextAfter[1]='Test Swimmer';
  match.regionalEvidence.eventHeading='#5 Women 35-39 50 LC Meter Free Mixed';
  assert.equal(normalizeReviewedSubgroups(snapshot,review,documents).results[0].gender,'F');
  match.localResult.sourceName='Test A Swimmer';match.regionalEvidence.contextAfter[1]='Test A Swimmer';
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/complete matching fields/);
  match.localResult.sourceName='Test Swimmer';match.regionalEvidence.contextAfter[1]='Test Swimmer';
  match.regionalEvidence.eventHeading='#5 Mixed 35-39 50 LC Meter Free';
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/event heading must agree/);
});
test('reviewed relays match all four ordered identities and preserve unavailable national team letters',()=>{
  const fixture=subgroupFixture(),{snapshot,review,documents}=fixture,c=snapshot.captures[0];
  const people=[['TEST1','Test Swimmer','Women',36],['TEST2','Member Two','Men/Open',40],['TEST3','Member Three','Women',36],['TEST4','Member Four','Men/Open',40]];
  c.text=c.text.replace('1 swimmers · 1 individual swims · 0 relays','4 swimmers · 4 individual swims · 1 relays');
  for(const [id,name,gender,age] of people.slice(1)) {
    c.text+=`\n${name}\n${gender} ${age}`;
    c.links.push({name,url:`/results/individual-results?SwimmerID=${id}`});
    c.tables.push({html:table(row('35.00',`/results/swim?s=${id}`))});
  }
  const html='<tr><td>Mixed 200 Free Relay 120-159</td><td>'+people.map(([id,name])=>`<a href="/results/individual-results?SwimmerID=${id}">${name}</a>`).join(', ')+'</td><td>1</td><td><a href="/results/swim?s=456">2:01.02</a></td></tr>';
  c.tables.push({html:table(html)});
  const match=review.matched[0];
  match.localResult={kind:'relay',event:'200 Free Relay',course:'LCM',gender:'X',ageGroup:'120-159',timeText:'2:01.02',sourceClubToken:'WVM-12',localClubCode:'WVM',relayName:'A',members:['Swimmer, Test W36','Two, Member M40','Three, Member W36','Four, Member M40']};
  match.usmsResult={kind:'relay',meetId:review.meetId,sourceClubCode:'HMS',html};
  Object.assign(match.regionalEvidence,{eventHeading:'Mixed 120-159 200 LC Meter Free Relay',contextBefore:['Mixed 120-159 200 LC Meter Free Relay','A'],contextAfter:['1','2:01.02',...match.localResult.members]});
  const result=normalizeReviewedSubgroups(snapshot,review,documents).results[0];
  assert.deepEqual(result.members.map(member=>member.usmsId),['TEST1','TEST2','TEST3','TEST4']);
  assert.deepEqual(result.source.payload.subgroupReview.relayLetterComparison,{local:'A',usms:'',status:'usms-not-published'});
  validatePacketResult(result);
  match.regionalEvidence.contextAfter=['1','2:01.02',...match.localResult.members.map((member,index)=>`${index+1}) ${member}`)];
  assert.equal(normalizeReviewedSubgroups(snapshot,review,documents).results.length,1);
  match.regionalEvidence.contextAfter[2]=`2) ${match.localResult.members[0]}`;
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/complete matching fields/);
  match.regionalEvidence.contextAfter[2]=`1) ${match.localResult.members[0]}`;
  snapshot.details=[{url:'/results/swim?s=456',tables:["<table><tbody><tr><th>Club:</th><td>HMS</td></tr><tr><th>Relay Team:</th><td>HMS 'B'Mixed 120-159</td></tr></tbody></table>"]}];
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/team letters disagree/);
  snapshot.details=[];
  match.localResult.members.reverse();
  assert.throws(()=>normalizeReviewedSubgroups(snapshot,review,documents),/exactly one USMS/);
});
