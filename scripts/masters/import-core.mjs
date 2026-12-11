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
const reviewedUmbrellaNames = Object.freeze({HMS:['Hydropower Masters Swim Club','Hydropower']});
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
function normalizeClubCapture(snapshot, reviewedUmbrella = false) {
  if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.captures) || !snapshot.capturedAt) return fail('Expected a versioned USMS capture.');
  const results=[], seen=new Set(), warnings=[];
  const details=new Map((snapshot.details??[]).map(d=>[d.url,d]));
  for (const capture of snapshot.captures) {
    const path = capture.url;
    const clubCode = path.match(/^\/results\/meets\/[A-Za-z0-9_-]+\/club\/(VS|WVM|WENM|HMS)$/)?.[1];
    if (!clubCode) return fail('Capture must be an exact supported club results page (VS, WVM or WENM).');
    if (clubCode === 'HMS' && !reviewedUmbrella) return fail('HMS requires a reviewed per-result subgroup match.');
    const sourceLines=capture.text.split('\n').map(text=>({text,cleaned:clean(text)})).filter(line=>line.cleaned);
    const lines=sourceLines.map(line=>line.cleaned);
    const clubNames=reviewedUmbrellaNames[clubCode]??[mastersClubs[clubCode]];
    const clubIndex=lines.findIndex((line,index)=>line===clubCode && clubNames.includes(lines[index-1]));
    if (clubIndex < 0) return fail(`${clubCode} club heading mismatch.`);
    const clubName=lines[clubIndex-1];
    const [name,dateText,course] = lines.slice(clubIndex+1,clubIndex+4);
    if (!['SCY','SCM','LCM'].includes(course)) return fail('Missing meet course.');
    const dates=dateText.split(' – ').map(parseDate);
    const meet={id:path.split('/')[3],name,startDate:dates[0],endDate:dates.at(-1),course,sourceUrl:origin+path.replace(`/club/${clubCode}`,'')};
    const counts=lines.find(l=>/^\d+ swimmers ·/.test(l))?.match(/^(\d+) swimmers · (\d+) individual swims · (\d+) relays$/);
    const sections=Array.isArray(capture.athleteSections)?capture.athleteSections:null;
    if (!counts || Number(counts[1]) !== (sections?.length ?? capture.links.length)) return fail(`Roster count mismatch: ${path}`);
    let swims=0,relays=0;
    let personLine = lines.findIndex(l=>/^\d+ swimmers ·/.test(l));
    const tableOwners=new Map();
    const people=sections ? sections.map((section,sectionIndex)=>{
      const name=clean(section.name??''),category=clean(section.category??'').match(/^(Women|Men\/Open) (\d+)$/);
      if(!name || !category || !Array.isArray(section.tableIndices)) return fail('Invalid captured athlete section.');
      const headingDom=new JSDOM(section.headingHtml??'');
      const heading=headingDom.window.document.querySelector('h2');
      const observedName=clean(heading?.textContent??''),observedProfile=heading?.querySelector('a')?.getAttribute('href')??null;
      const observedCategory=clean(heading?.nextElementSibling?.textContent??'');
      headingDom.window.close();
      if(observedName!==name || observedProfile!==(section.profileUrl??null) || observedCategory!==clean(section.category))
        return fail('Athlete section metadata disagrees with its observed heading.');
      const profile=section.profileUrl?new URL(section.profileUrl,origin):null;
      const usmsId=profile?.origin===origin && profile.pathname==='/results/individual-results'?profile.searchParams.get('SwimmerID'):null;
      if((!usmsId || !/^[A-Za-z0-9_-]{1,80}$/.test(usmsId)) && !(reviewedUmbrella && clubCode==='HMS'))
        return fail('Missing stable USMS swimmer ID.');
      const sourceHeader={heading:section.name,category:section.category,link:{name:section.name,url:section.profileUrl??null},
        headingHtml:section.headingHtml,tableIndices:section.tableIndices,...(section.meetResultsUrl?{meetResultsUrl:section.meetResultsUrl}:{})};
      const person={...(usmsId?{usmsId}:{}),name,gender:category[1]==='Women'?'F':'M',age:Number(category[2]),sourceHeader,sectionIndex};
      for(const tableIndex of section.tableIndices) {
        if(!Number.isSafeInteger(tableIndex) || tableIndex<0 || tableIndex>=capture.tables.length || tableOwners.has(tableIndex))
          return fail('Captured individual tables must have one unambiguous athlete section.');
        tableOwners.set(tableIndex,person);
      }
      return person;
    }) : capture.links.map((link,tableIndex)=>{
      const name=clean(link.name);
      const i=lines.findIndex((line,index)=>index>personLine && line===name && /^(Women|Men\/Open) \d+$/.test(lines[index+1]??''));
      const category=lines[i+1]?.match(/^(Women|Men\/Open) (\d+)$/);
      personLine=i;
      if (!category) return fail(`Missing age/category for ${name}`);
      const usmsId=new URL(link.url,origin).searchParams.get('SwimmerID');
      if (!usmsId) return fail('Missing stable USMS swimmer ID.');
      const sourceHeader={heading:sourceLines[i].text,category:sourceLines[i+1].text,link:{name:link.name,url:link.url}};
      const person={usmsId,name,gender:category[1]==='Women'?'F':'M',age:Number(category[2]),sourceHeader};
      tableOwners.set(tableIndex,person);
      return person;
    });
    for (let tableIndex=0;tableIndex<capture.tables.length;tableIndex++) {
      const person=tableOwners.get(tableIndex),relay=!person;
      for (const row of tableRows(capture.tables[tableIndex].html)) {
        let athlete,gender,age,ageGroup,event,time,members=[];
        if (relay && row.split) return fail('A relay row cannot be classified as an individual split.');
        if (relay) {
          relays++;
          const match=row.cells[0].match(/^(Women|Men\/Open|Men|Mixed) (.+ Relay) (\d+(?:-\d+|\+))$/);
          if (!match) return fail(`Invalid relay event: ${row.cells[0]}`);
          gender=match[1]==='Women'?'F':match[1]==='Mixed'?'X':'M'; event=eventCode(match[2]);ageGroup=match[3];time=row.cells[3];
          members=row.links.filter(l=>l.url.includes('SwimmerID=')).map((l,i)=>{
            const usmsId=new URL(l.url,origin).searchParams.get('SwimmerID'), candidates=people.filter(p=>p.usmsId===usmsId);
            const memberPerson=candidates[0];
            const consistent=memberPerson && candidates.every(p=>p.gender===memberPerson.gender && p.age===memberPerson.age);
            return {leg:i+1,usmsId,name:l.text,...(consistent?{gender:memberPerson.gender,age:memberPerson.age}:{})};
          });
          if (members.length !== 4) warnings.push(`${meet.id}: relay has ${members.length} identified members`);
        } else {
          swims++;athlete={...(person.usmsId?{usmsId:person.usmsId}:{}),name:person.name};gender=person.gender;age=person.age;
          event=eventCode(row.eventText);ageGroup=row.cells[1];time=row.cells[3];
        }
        const status=['DQ','NS','SCR','DNF','EXH'].includes(time)?time:'OK';
        const swimLink=row.links.find(l=>l.url.startsWith('/results/swim?s='))?.url;
        const heatLink=row.links.find(l=>l.url.includes('/heat?'))?.url;
        const occurrence=swimLink ? `swim-${new URL(swimLink,origin).searchParams.get('s')}` : `entry-${hash({meet:meet.id,athlete:athlete?.usmsId,event,gender,ageGroup,heatLink,members:members.map(m=>m.usmsId),...(clubCode==='VS'?{}:{clubCode}),...(row.split?{split:true}:{}),...(!relay&&!person.usmsId?{unlinkedSection:person.sectionIndex}:{})}).slice(0,32)}`;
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
          ...(!relay?{swimmerHeader:person.sourceHeader}:{}),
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
export function normalizeCapture(snapshot) {
  return normalizeClubCapture(snapshot);
}

const subgroupTokens = ['WVM','WVM-IW','WVM-12','Wenatchee Valley','Wenatchee Valley-35'];
function nameKey(value) {
  const parts = String(value ?? '').split(',').map(clean);
  const name = parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(' ');
  return clean(name.normalize('NFKC').replaceAll('.', '')).toLowerCase();
}
function localTuple(local, allowIncomplete = false) {
  let time = String(local.timeText ?? '').replace(/\s*(?:\(I\)|I)$/, '');
  // Unknown annotations remain held. Their timed performance can still collide
  // with a selected row, so they cannot disappear from local uniqueness checks.
  const heldAnnotation=allowIncomplete && time.match(/^((?:\d+:)?\d{1,2}\.\d{2})\s+\([A-Z]\)$/);
  if(heldAnnotation)time=heldAnnotation[1];
  const status = ['DQ','NS','SCR','DNF','EXH'].includes(time) ? time : 'OK';
  const tuple = {kind:local.kind,event:eventCode(local.event),course:local.course,
    gender:local.gender,ageGroup:local.ageGroup,status,...(status==='OK'?{timeMs:timeMs(time)}:{})};
  if(heldAnnotation)return {...tuple,identityIncomplete:true,statusUnknown:true};
  if (local.kind === 'swim') {
    if(allowIncomplete && (!local.name || !Number.isSafeInteger(local.age))) return {...tuple,identityIncomplete:true};
    return {...tuple,age:local.age,name:nameKey(local.name)};
  }
  if (local.kind !== 'relay') return fail('Invalid local result kind.');
  if (local.members?.length !== 4 || local.members.some(member=>!/^(.*)\s+([MW])(\d{1,3})$/.test(member))) {
    if(allowIncomplete) return {...tuple,identityIncomplete:true};
    return fail('Reviewed relays require four ordered local members.');
  }
  return {...tuple,members:local.members.map((member,index)=>{
    const match = member.match(/^(.*)\s+([MW])(\d{1,3})$/);
    if (!match) return fail('Reviewed relay member needs its exact name, category and age.');
    return {leg:index+1,name:nameKey(match[1]),gender:match[2]==='W'?'F':'M',age:Number(match[3])};
  })};
}
function resultTuple(result) {
  const tuple = {kind:result.kind,event:result.event,course:result.course,gender:result.gender,
    ageGroup:result.ageGroup,status:result.status,...(result.status==='OK'?{timeMs:result.timeMs}:{})};
  return result.kind === 'swim' ? {...tuple,age:result.age,name:nameKey(result.athlete.name)}
    : {...tuple,members:result.members.map(member=>({leg:member.leg,name:nameKey(member.name),gender:member.gender,age:member.age}))};
}
function equal(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function sourceClubLine(local,evidence) {
  return evidence?.sourceLine===local?.sourceClubToken
    || (local?.kind==='swim' && evidence?.sourceLine===`${local.age} ${local.sourceClubToken}`);
}

/** Select explicit, reviewed local-club rows from a fully validated umbrella capture. */
export function normalizeReviewedSubgroups(snapshot, review, documents = new Map()) {
  if (review.schemaVersion !== 1 || review.sourceClubCode !== 'HMS' || review.localClubCode !== 'WVM'
    || !Array.isArray(review.matched) || !Array.isArray(review.unmatched)
    || !Number.isFinite(Date.parse(review.reviewedAt))) return fail('A dated, versioned subgroup review is required.');
  if ((review.unresolvedMentions?.length??0)>0) return fail('Unresolved local source mentions must be reviewed before import.');
  // This verifies the complete source roster/table counts before selecting any rows.
  const raw = normalizeClubCapture(snapshot, true);
  if (raw.results.some(result=>result.clubCode!=='HMS' || result.meet.id!==review.meetId))
    return fail('A subgroup review must cover exactly its original HMS meet capture.');
  const localInventory = [...review.matched,...review.unmatched].map(entry=>entry.localResult);
  if (localInventory.some(local=>!local)) return fail('Every matched or held local row must retain its structured localResult.');
  const localTuples = localInventory.map(local=>localTuple(local,true));
  const selected = [], usedResults = new Set(), usedLocalRows = new Set();
  for (const match of review.matched) {
    const local = match.localResult, evidence = match.regionalEvidence;
    if (match.reviewStatus !== 'visually-reviewed-exact-match' || !subgroupTokens.includes(local?.sourceClubToken)
      || local.localClubCode !== 'WVM' || !sourceClubLine(local,evidence)
      || !/^https:\/\/inlandnwmastersnew\.org\/.*\.pdf$/i.test(evidence?.sourceUrl ?? '')
      || !/^[a-f0-9]{64}$/.test(evidence.sourceSha256 ?? '')
      || !Number.isSafeInteger(evidence.page) || evidence.page<1
      || !Number.isSafeInteger(evidence.line) || evidence.line<1)
      return fail('Each subgroup occurrence requires visually reviewed local PDF evidence.');
    const document = documents.get(evidence.sourcePdf);
    if (!document || createHash('sha256').update(document).digest('hex') !== evidence.sourceSha256)
      return fail('Local PDF file hash does not match the reviewed evidence.');
    const localKey = `${evidence.sourceSha256}:${evidence.page}:${evidence.line}`;
    if (usedLocalRows.has(localKey)) return fail('A local source row was selected more than once.');
    usedLocalRows.add(localKey);
    const tuple = localTuple(local);
    const performanceKey = (candidate,unknownStatus=false) => Object.fromEntries(Object.entries(candidate).filter(([key])=>!['name','age','members','identityIncomplete','statusUnknown',...(unknownStatus?['status']:[])].includes(key)));
    if (localTuples.filter(candidate=>candidate.identityIncomplete
      ? equal(performanceKey(candidate,candidate.statusUnknown),performanceKey(tuple,candidate.statusUnknown)) : equal(candidate,tuple)).length !== 1)
      return fail('A subgroup tuple must identify exactly one local row, including held rows.');
    const candidates = raw.results.filter(result=>equal(resultTuple(result),tuple));
    if (candidates.length !== 1) return fail('A subgroup tuple must match exactly one USMS occurrence.');
    const result = candidates[0];
    if ((result.kind==='swim' && !/^[A-Za-z0-9_-]{1,80}$/.test(result.athlete.usmsId??''))
      || (result.kind==='relay' && (result.members.length!==4 || result.members.some(member=>!/^[A-Za-z0-9_-]{1,80}$/.test(member.usmsId??'')))))
      return fail('Selected subgroup occurrences require actual global USMS swimmer IDs.');
    if (usedResults.has(result.id)) return fail('A USMS occurrence was selected by more than one local row.');
    usedResults.add(result.id);
    if (match.usmsResult?.html !== result.source.payload.rowHtml
      || match.usmsResult?.sourceClubCode !== 'HMS' || match.usmsResult?.meetId !== result.meet.id
      || match.usmsResult?.kind !== result.kind
      || (result.kind==='swim' && match.usmsResult?.athlete?.usmsId !== result.athlete.usmsId)
      || result.split)
      return fail('Reviewed USMS occurrence does not match the original captured row.');
    if (review.localMeet?.startDate !== result.meet.startDate || review.localMeet?.endDate !== result.meet.endDate
      || review.localMeet?.course !== result.course) return fail('Local and USMS meet dates/course must agree.');
    if (result.kind==='relay' && result.relayName && result.relayName!==local.relayName)
      return fail('Published local and USMS relay team letters disagree.');
    const context = [...(evidence.contextBefore??[]),evidence.sourceLine,...(evidence.contextAfter??[])];
    const sourceName=local.sourceName??local.name;
    const combinedNameAge=context.some(line=>line.replace(/^\d+ /,'')===`${sourceName} ${local.age}`);
    if (!context.includes(local.timeText) || (result.kind==='swim' && (!(combinedNameAge || context.some(line=>line.replace(/^\d+ /,'')===sourceName))
      || nameKey(sourceName)!==nameKey(local.name) || !(combinedNameAge || context.includes(String(local.age)) || evidence.sourceLine===`${local.age} ${local.sourceClubToken}`)))
      || (result.kind==='relay' && (!local.members.every((member,index)=>context.includes(member)||context.includes(`${index+1}) ${member}`))
        || !/^[A-Z]$/.test(local.relayName ?? '') || !context.includes(local.relayName))))
      return fail('Local source row context does not contain the complete matching fields.');
    const heading = evidence.eventHeading?.match(/^(?:Event\s+\d+[A-Z]?\s+|#\d+[A-Z]?\s+)?(Women|Men|Mixed)\s+(\d+(?:-\d+|\+))\s+(\d+)\s+(Yard|SC Meter|LC Meter)\s+(Free|Freestyle|Back|Backstroke|Breast|Breaststroke|Fly|Butterfly|IM|Medley)(?: Mixed)?( Relay)?$/);
    const headingStroke=heading && ({Freestyle:'Free',Backstroke:'Back',Breaststroke:'Breast',Butterfly:'Fly'})[heading[5]] || heading?.[5];
    if (!heading || ({Women:'F',Men:'M',Mixed:'X'})[heading[1]]!==local.gender || heading[2]!==local.ageGroup
      || ({Yard:'SCY','SC Meter':'SCM','LC Meter':'LCM'})[heading[4]]!==local.course
      || eventCode(`${heading[3]} ${headingStroke}${heading[6]??''}`)!==tuple.event)
      return fail('Local event heading must agree with the matched result.');
    const {source,...matchedResult} = result;
    const subgroupReview = {schemaVersion:1,reviewStatus:match.reviewStatus,reviewedAt:review.reviewedAt,
      sourceSnapshotSha256:raw.sourceSha256,usmsMatchCount:1,localMatchCount:1,matchedResult,
      localInventoryCount:localInventory.length,localMeet:review.localMeet,localResult:local,localCanonical:tuple,regionalEvidence:evidence,
      ...(result.kind==='relay'?{relayLetterComparison:{local:local.relayName,usms:result.relayName,
        status:result.relayName?'matched':'usms-not-published'}}:{})};
    const payload = {...source.payload,subgroupReview};
    selected.push({...result,subgroupCode:local.sourceClubToken,source:{...source,payload,sha256:hash(payload)}});
  }
  return {...raw,results:selected,reviewSha256:hash(review),
    coverage:{captured:raw.results.length,selected:selected.length,excluded:raw.results.length-selected.length,held:review.unmatched.length},
    summary:summarize(selected)};
}

export function validatePacketResult(row) {
  if (row.source?.sha256 !== hash(row.source?.payload)) return fail('Packet source evidence mismatch.');
  const header = row.source.payload?.clubHeader;
  if (row.clubCode === 'HMS') {
    const review = row.source.payload.subgroupReview;
    const {source:ignoredSource,subgroupCode,...canonical} = row;
    void ignoredSource;
    if ((row.kind==='swim' && !/^[A-Za-z0-9_-]{1,80}$/.test(row.athlete?.usmsId??''))
      || (row.kind==='relay' && (row.members?.length!==4 || row.members.some(member=>!/^[A-Za-z0-9_-]{1,80}$/.test(member.usmsId??''))))
      || !subgroupTokens.includes(subgroupCode) || header?.code!=='HMS' || !reviewedUmbrellaNames.HMS.includes(header?.name)
      || header?.url!==`/results/meets/${row.meet.id}/club/HMS`
      || review?.reviewStatus!=='visually-reviewed-exact-match' || !equal(review.matchedResult,canonical)
      || !equal(review.localCanonical,resultTuple(row)) || !equal(localTuple(review.localResult),resultTuple(row))
      || !sourceClubLine(review.localResult,review.regionalEvidence) || review.localResult?.sourceClubToken!==subgroupCode)
      return fail('Packet subgroup attribution evidence mismatch.');
  } else {
    if (!Object.hasOwn(mastersClubs,row.clubCode) || Object.hasOwn(row,'subgroupCode')) return fail('Unsupported packet club representation.');
    if (row.clubCode!=='VS' && (header?.code!==row.clubCode || header?.name!==mastersClubs[row.clubCode]
      || header?.url!==`/results/meets/${row.meet.id}/club/${row.clubCode}`)) return fail('Packet club representation evidence mismatch.');
  }
}
export function summarize(results) {
  return {results:results.length,individual:results.filter(r=>r.kind==='swim').length,relays:results.filter(r=>r.kind==='relay').length,
    athletes:new Set(results.flatMap(r=>r.athlete?[r.athlete.usmsId]:(r.members??[]).map(m=>m.usmsId)).filter(Boolean)).size,
    meets:new Set(results.map(r=>r.meet.id)).size,statuses:Object.fromEntries([...new Set(results.map(r=>r.status))].map(s=>[s,results.filter(r=>r.status===s).length])),
    withSplits:results.filter(r=>r.splits?.length).length,splitEntries:results.filter(r=>r.split).length,
    clubCodes:Object.fromEntries([...new Set(results.map(r=>r.clubCode))].sort().map(code=>[code,results.filter(r=>r.clubCode===code).length])),
    subgroups:Object.fromEntries([...new Set(results.map(r=>r.subgroupCode).filter(Boolean))].sort().map(code=>[code,results.filter(r=>r.subgroupCode===code).length]))};
}
export function batchSql(results, ownerId) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ownerId)) return fail('Valid owner UUID required.');
  if (results.length>100) return fail('At most 100 results per batch.');
  const json=JSON.stringify({results});
  // Hex decoding avoids quoting hazards and retains exact JSON/newlines.
  return `begin;\nset local role authenticated;\nselect set_config('request.jwt.claim.sub','${ownerId}',true);\nselect public.import_masters_results(convert_from(decode('${Buffer.from(json).toString('hex')}','hex'),'UTF8')::jsonb);\ncommit;\n`;
}
