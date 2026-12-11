import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';

export const hash = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const origin = 'https://www.usms.org';
// Codes identify representation at the meet, never a swimmer's current club.
export const mastersClubs = Object.freeze({
  VS: 'Velocity Swimming',
  WVM: 'Wenatchee Valley Masters',
  WENM: 'Wenatchee Valley Masters',
});
const clean = (value) => value.replace(/\s+/g, ' ').trim();
const fail = (message) => { throw new Error(message); };
const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
export function parseDate(value) {
  const match = value.match(/^(\w+) (\d{1,2}), (\d{4})$/);
  if (!match || !months.includes(match[1])) return fail(`Invalid source date: ${value}`);
  return `${match[3]}-${String(months.indexOf(match[1]) + 1).padStart(2,'0')}-${match[2].padStart(2,'0')}`;
}
export function timeMs(value) {
  if (!/^(?:\d+:)?\d{1,2}\.\d{2}$/.test(value)) return fail(`Invalid source time: ${value}`);
  const [seconds, minutes = '0'] = value.split(':').reverse();
  const [whole, fraction] = seconds.split('.');
  return Number(minutes) * 60000 + Number(whole) * 1000 + Number(fraction) * 10;
}
export function eventCode(value) {
  const match = value.match(/^(\d+) (Free|Back|Breast|Fly|IM|Medley)( Relay)?$/);
  if (!match) return fail(`Unsupported USMS event: ${value}`);
  return `${match[1]}_${({ Free:'FR',Back:'BK',Breast:'BR',Fly:'FL',IM:'IM',Medley:'MED' })[match[2]]}${match[3] ? '-R' : ''}`;
}
function tableRows(html) {
  const dom = new JSDOM(html);
  const rows = [...dom.window.document.querySelectorAll('tbody tr')].map(row => {
    const eventCell = row.querySelector('td')?.cloneNode(true);
    // USMS renders this badge adjacent to the event without a separating space.
    // Keep its meaning; it is not part of the event name or an ordinary finish.
    const splitLabels = [...(eventCell?.querySelectorAll('span') ?? [])]
      .filter(label => clean(label.textContent) === 'Split');
    for (const label of splitLabels) label.remove();
    return {
      cells: [...row.querySelectorAll('td')].map(cell => clean(cell.textContent)),
      eventText: clean(eventCell?.textContent ?? ''),
      split: splitLabels.length > 0,
      links: [...row.querySelectorAll('a')].map(a => ({ text:clean(a.textContent), url:a.getAttribute('href') })),
      html: row.outerHTML,
    };
  });
  dom.window.close();
  return rows;
}
function detailData(detail) {
  if (!detail) return {};
  const dom = new JSDOM(detail.tables.join(''));
  const info = Object.fromEntries([...dom.window.document.querySelectorAll('tr')].filter(r=>r.querySelector('th') && r.querySelector('td')).map(r=>[clean(r.querySelector('th').textContent),clean(r.querySelector('td').textContent)]));
  let splits=[], splitError=false;
  try {
    splits = [...dom.window.document.querySelectorAll('table')].filter(t=>t.querySelector('thead')?.textContent.includes('Cumulative')).flatMap(t=>[...t.querySelectorAll('tbody tr')].map(r=>{
      const [distance,cumulative,lap] = [...r.querySelectorAll('td')].map(c=>clean(c.textContent));
      return { distance:Number(distance), cumulativeMs:timeMs(cumulative), ...(/^\d/.test(lap)?{lapMs:timeMs(lap)}:{}) };
    }));
  } catch {
    splitError=true;
  }
  const heat = [...dom.window.document.querySelectorAll('a')].find(a=>a.getAttribute('href')?.includes('/heat?'))?.getAttribute('href');
  const round = heat ? new URL(heat,origin).searchParams.get('round') : null;
  dom.window.close();
  return { info, splits, splitError, round:round === 'Prelims' ? 'P' : round === 'Semifinals' ? 'S' : 'F' };
}
function consistentSplits(splits,event,finalTime) {
  const distance=Number(event.split('_')[0]);
  return splits.every((split,index)=>{
    const previous=splits[index-1];
    return Number.isSafeInteger(split.distance) && split.distance>0 && split.distance<=distance
      && Number.isSafeInteger(split.cumulativeMs) && split.cumulativeMs>0
      && (!previous || (split.distance>previous.distance && split.cumulativeMs>previous.cumulativeMs))
      && (finalTime===undefined || (split.cumulativeMs<=finalTime && (split.distance!==distance || split.cumulativeMs===finalTime)))
      && (split.lapMs===undefined || (Number.isSafeInteger(split.lapMs) && split.lapMs>0 && split.lapMs<=split.cumulativeMs));
  });
}
export function normalizeCapture(snapshot) {
  if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.captures) || !snapshot.capturedAt) return fail('Expected a versioned USMS capture.');
  const results=[], seen=new Set(), warnings=[];
  const details=new Map((snapshot.details??[]).map(d=>[d.url,d]));
  for (const capture of snapshot.captures) {
    const path = capture.url;
    const clubCode = path.match(/^\/results\/meets\/[A-Za-z0-9_-]+\/club\/(VS|WVM|WENM)$/)?.[1];
    if (!clubCode) return fail('Capture must be an exact supported club results page (VS, WVM or WENM).');
    const clubName = mastersClubs[clubCode];
    const sourceLines=capture.text.split('\n').map(text=>({text,cleaned:clean(text)})).filter(line=>line.cleaned);
    const lines=sourceLines.map(line=>line.cleaned);
    const clubIndex=lines.indexOf(clubCode);
    if (clubIndex < 0 || lines[clubIndex-1] !== clubName) return fail(`${clubCode} club heading mismatch.`);
    const [name,dateText,course] = lines.slice(clubIndex+1,clubIndex+4);
    if (!['SCY','SCM','LCM'].includes(course)) return fail('Missing meet course.');
    const dates=dateText.split(' – ').map(parseDate);
    const meet={id:path.split('/')[3],name,startDate:dates[0],endDate:dates.at(-1),course,sourceUrl:origin+path.replace(`/club/${clubCode}`,'')};
    const counts=lines.find(l=>/^\d+ swimmers ·/.test(l))?.match(/^(\d+) swimmers · (\d+) individual swims · (\d+) relays$/);
    if (!counts || Number(counts[1]) !== capture.links.length) return fail(`Roster count mismatch: ${path}`);
    let swims=0,relays=0;
    let personLine = lines.findIndex(l=>/^\d+ swimmers ·/.test(l));
    const people=capture.links.map(link=>{
      const name=clean(link.name);
      const i=lines.findIndex((line,index)=>index>personLine && line===name && /^(Women|Men\/Open) \d+$/.test(lines[index+1]??''));
      const category=lines[i+1]?.match(/^(Women|Men\/Open) (\d+)$/);
      personLine=i;
      if (!category) return fail(`Missing age/category for ${name}`);
      const usmsId=new URL(link.url,origin).searchParams.get('SwimmerID');
      if (!usmsId) return fail('Missing stable USMS swimmer ID.');
      const sourceHeader={heading:sourceLines[i].text,category:sourceLines[i+1].text,link:{name:link.name,url:link.url}};
      return {usmsId,name,gender:category[1]==='Women'?'F':'M',age:Number(category[2]),sourceHeader};
    });
    for (let tableIndex=0;tableIndex<capture.tables.length;tableIndex++) {
      const relay=tableIndex>=people.length;
      for (const row of tableRows(capture.tables[tableIndex].html)) {
        let athlete,gender,age,ageGroup,event,time,members=[];
        if (relay && row.split) return fail('A relay row cannot be classified as an individual split.');
        if (relay) {
          relays++;
          const match=row.cells[0].match(/^(Women|Men\/Open|Men|Mixed) (.+ Relay) (\d+(?:-\d+|\+))$/);
          if (!match) return fail(`Invalid relay event: ${row.cells[0]}`);
          gender=match[1]==='Women'?'F':match[1]==='Mixed'?'X':'M'; event=eventCode(match[2]);ageGroup=match[3];time=row.cells[3];
          members=row.links.filter(l=>l.url.includes('SwimmerID=')).map((l,i)=>{
            const usmsId=new URL(l.url,origin).searchParams.get('SwimmerID'), person=people.find(p=>p.usmsId===usmsId);
            return {leg:i+1,usmsId,name:l.text,...(person?{gender:person.gender,age:person.age}:{})};
          });
          if (members.length !== 4) warnings.push(`${meet.id}: relay has ${members.length} identified members`);
        } else {
          swims++; const person=people[tableIndex];athlete={usmsId:person.usmsId,name:person.name};gender=person.gender;age=person.age;
          event=eventCode(row.eventText);ageGroup=row.cells[1];time=row.cells[3];
        }
        const status=['DQ','NS','SCR','DNF','EXH'].includes(time)?time:'OK';
        const swimLink=row.links.find(l=>l.url.startsWith('/results/swim?s='))?.url;
        const heatLink=row.links.find(l=>l.url.includes('/heat?'))?.url;
        const occurrence=swimLink ? `swim-${new URL(swimLink,origin).searchParams.get('s')}` : `entry-${hash({meet:meet.id,athlete:athlete?.usmsId,event,gender,ageGroup,heatLink,members:members.map(m=>m.usmsId),...(clubCode==='VS'?{}:{clubCode}),...(row.split?{split:true}:{})}).slice(0,32)}`;
        if (seen.has(occurrence)) return fail(`Duplicate source occurrence: ${occurrence}`);
        seen.add(occurrence);
        const detail=details.get(swimLink), parsed=detailData(detail);
        const finalTime=status==='OK'?timeMs(time):undefined;
        if (parsed.info?.['Club:'] && ![`${clubName} (${clubCode})`,clubCode].includes(parsed.info['Club:'])) return fail(`Detail club mismatch: ${occurrence}`);
        if (parsed.info?.['Final Time:'] && status==='OK' && timeMs(parsed.info['Final Time:'])!==finalTime) return fail(`Detail time mismatch: ${occurrence}`);
        const relayName=relay ? parsed.info?.['Relay Team:']?.match(new RegExp(`^${clubCode}\\s+'([A-Z]*)'`))?.[1] ?? '' : undefined;
        let splits=parsed.splits??[];
        const splitIssue=parsed.splitError || !consistentSplits(splits,event,finalTime)
          ? 'Inconsistent published splits omitted; raw detail retained.' : undefined;
        if(splitIssue){splits=[];warnings.push(`${occurrence}: ${splitIssue}`);}
        const payload={rowHtml:row.html,meetHeader:{name,dateText,course},clubHeader:{code:clubCode,name:clubName,url:path},
          ...(!relay?{swimmerHeader:people[tableIndex].sourceHeader}:{}),
          ...(detail?{detail}:{}),...(splitIssue?{splitIssue}:{}),dateBasis:dates.length===1?'single-day-meet':'meet-range; exact swim date not published'};
        results.push({id:occurrence,kind:relay?'relay':'swim',clubCode,meet, ...(athlete?{athlete,age}:{}),
          date:meet.startDate,datePrecision:meet.startDate===meet.endDate?'day':'meet',event,course,gender,ageGroup,status,
          ...(row.split?{split:true}:{}),
          ...(status==='OK'?{timeMs:finalTime}:{}),round:parsed.round??'F',...(relay?{members,relayName}:{}),splits,
          source:{url:origin+(swimLink??path),sha256:hash(payload),capturedAt:snapshot.capturedAt,payload}});
      }
    }
    if (swims!==Number(counts[2]) || relays!==Number(counts[3])) return fail(`Result count mismatch for ${path}: ${swims}/${relays}`);
  }
  return {schemaVersion:1,sourceSha256:hash(snapshot),results,warnings,summary:summarize(results)};
}
export function summarize(results) {
  return {results:results.length,individual:results.filter(r=>r.kind==='swim').length,relays:results.filter(r=>r.kind==='relay').length,
    athletes:new Set(results.flatMap(r=>r.athlete?[r.athlete.usmsId]:(r.members??[]).map(m=>m.usmsId).filter(Boolean))).size,
    meets:new Set(results.map(r=>r.meet.id)).size,statuses:Object.fromEntries([...new Set(results.map(r=>r.status))].map(s=>[s,results.filter(r=>r.status===s).length])),
    withSplits:results.filter(r=>r.splits?.length).length,splitEntries:results.filter(r=>r.split).length,
    clubCodes:Object.fromEntries([...new Set(results.map(r=>r.clubCode))].sort().map(code=>[code,results.filter(r=>r.clubCode===code).length]))};
}
export function batchSql(results, ownerId) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ownerId)) return fail('Valid owner UUID required.');
  if (results.length>100) return fail('At most 100 results per batch.');
  const json=JSON.stringify({results});
  // Hex decoding avoids quoting hazards and retains exact JSON/newlines.
  return `begin;\nset local role authenticated;\nselect set_config('request.jwt.claim.sub','${ownerId}',true);\nselect public.import_masters_results(convert_from(decode('${Buffer.from(json).toString('hex')}','hex'),'UTF8')::jsonb);\ncommit;\n`;
}
