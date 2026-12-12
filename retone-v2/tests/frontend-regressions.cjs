const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

async function main() {
  const dom = new JSDOM('<main id="app"></main>', {url:'https://retone.test/'});
  const context = vm.createContext({
    window:dom.window, document:dom.window.document,
    sessionStorage:dom.window.sessionStorage, localStorage:dom.window.localStorage,
    setTimeout, clearTimeout, setInterval, clearInterval, crypto,
    fetch:async()=>{ throw new Error('unexpected network request'); },
    Notification:function(){}, FileReader:function(){}, alert(){}, confirm(){return true},
    console, URL, URLSearchParams, FormData:dom.window.FormData,
  });
  let source = fs.readFileSync(new URL('../public/app.js', `file://${__filename}`), 'utf8');
  const roomCss = fs.readFileSync(new URL('../public/room-updates.css', `file://${__filename}`), 'utf8');
  const authCss = fs.readFileSync(new URL('../public/auth.css', `file://${__filename}`), 'utf8');
  source = source.slice(0, source.lastIndexOf('\nif (new URLSearchParams(window.location.search)'));
  vm.runInContext(source, context);

  context.fetch = async url => {
    assert.equal(url, '/api/ai/cup-deposit-briefing');
    return {ok:true, json:async()=>({
      message:'일회용컵 보증금제를 전국으로 확대하면 어때?',
      result:{
        status:'perspectives',
        summary:'제주와 세종에서 컵을 반납하면 300원을 돌려주는 제도를 시작했어요.',
        issue:'컵 회수 확대에 대한 기대와 적용 대상의 형평성에 대한 우려가 있어요.',
        sources:[
          {kind:'fact',url:'https://example.org/start'},
          {kind:'perspective',url:'https://example.org/returns'},
          {kind:'perspective',url:'https://example.org/concerns'}
        ]
      }
    })};
  };
  await vm.runInContext('openCupDepositBriefing()', context);
  const briefing = dom.window.document.querySelector('.fact-finding');
  assert.equal(briefing.querySelector('h2').textContent, '관련 출처를 찾았어요');
  assert.doesNotMatch(briefing.textContent, /시연 예시/);
  assert.deepEqual(Array.from(briefing.querySelectorAll('.fact-conclusion b'), label=>label.textContent), ['확인된 사실', '의견이 갈리는 지점']);
  assert.equal(briefing.querySelectorAll('a[href^="https://"]').length, 3);
  vm.runInContext('closePopup()', context);

  const basketball = await vm.runInContext(`(async () => {
    const previousApi = api;
    const previousMessages = currentRoomMessages;
    const id = 'basketball-claim';
    let request;
    try {
      factFindings[id] = {version: 9, status: 'limited', expires_at: Date.now() + 60000};
      currentRoomMessages = [{id, mine: false, body: '야 근데 농구 처음 할 때 축구공으로 했대!'}];
      api = async (url, options) => {
        request = {url, method: options.method, body: JSON.parse(options.body)};
        return {
          version: FACT_FINDING_VERSION, status: 'clear', summary: '첫 농구 경기는 축구공으로 열렸어요.',
          sources: [{title: '스프링필드 칼리지', url: 'https://springfield.edu/about/birthplace-of-basketball'}],
          expires_at: Date.now() + 60000
        };
      };
      inspectMessage(id);
      const button = document.querySelector('#fact-check-start');
      await factCheckPending(button, id);
      return request;
    } finally {
      delete factFindings[id];
      currentRoomMessages = previousMessages;
      api = previousApi;
    }
  })()`, context);
  assert.equal(basketball.url, '/api/ai/fact-check');
  assert.equal(basketball.method, 'POST');
  assert.equal(basketball.body.message_id, 'basketball-claim');
  const basketballResult = dom.window.document.querySelector('.fact-finding');
  assert.match(basketballResult.querySelector('.fact-conclusion').textContent, /출처로 확인한 결론.*축구공/);
  assert.ok(basketballResult.querySelector('a[href="https://springfield.edu/about/birthplace-of-basketball"]'));
  assert.equal(basketballResult.querySelector('.fact-example-label'), null);
  vm.runInContext('closePopup()', context);

  const groupCreation = await vm.runInContext(`(async () => {
    const previousState = {api, data, openRoom, roomId, signedInId};
    roomId = 'direct-room';
    signedInId = 'me';
    data = {rooms: [{id: roomId, is_group: false, members: 2}]};
    const requests = [];
    let opened;
    try {
      api = async (url, options) => {
        if (url.startsWith('/api/friends')) return {friends: [{id: 'third', name: '친구'}]};
        if (url === '/api/rooms/direct-room/members') return ['me', 'peer'];
        if (url === '/api/rooms' && options?.method === 'POST') {
          requests.push(JSON.parse(options.body));
          return {id: 'group-room', is_group: true, members: 3};
        }
        throw new Error(url);
      };
      openRoom = async id => { opened = id; };
      await inviteFriends();
      document.querySelector('.invite-user').checked = true;
      await confirmInviteFriends(document.querySelector('.invite-friends-card button'));
      const modalCountBeforeCreate = document.querySelectorAll('.modal').length;
      document.querySelector('#converted-room-name').value = '우리 셋 모임';
      const create = document.querySelector('.invite-friends-card button');
      await Promise.all([createGroupFromDirect(create), createGroupFromDirect(create)]);
      return {modalCountBeforeCreate, modalCountAfterCreate: document.querySelectorAll('.modal').length, opened, requests, roomIds: data.rooms.map(room => room.id)};
    } finally {
      ({api, data, openRoom, roomId, signedInId} = previousState);
    }
  })()`, context);
  assert.equal(groupCreation.modalCountBeforeCreate, 1);
  assert.equal(groupCreation.modalCountAfterCreate, 0);
  assert.equal(groupCreation.opened, 'group-room');
  assert.deepEqual(Array.from(groupCreation.roomIds), ['direct-room', 'group-room']);
  assert.equal(groupCreation.requests.length, 1);
  assert.equal(groupCreation.requests[0].direct, false);
  assert.deepEqual(Array.from(groupCreation.requests[0].invitee_ids), ['peer', 'third']);

  const result = await vm.runInContext(`(async()=>{
    roomId='room-1'; signedInId='me'; signedIn='나';
    data={rooms:[{id:'room-1',members:2}],appointments:[],agreements:[],reflections:[],insights:[]};
    currentRoomMessages=[{id:'old',room_id:'room-1',mine:false,sender:'친구',body:'기존 메시지',unread:0}];
    const messageView = view;
    view=m=>'<article class="bubble '+(m.mine?'mine':'')+'" data-message-id="'+m.id+'">'+m.body+'<div class="bubble-tools"></div></article>';
    syncRoomExtras=()=>{}; notifyNewMessage=()=>{}; queueFactChecks=()=>{};
    document.body.innerHTML='<section class="chat"><section id="messages" data-room="room-1"><article class="bubble" data-message-id="old">기존 메시지<div class="bubble-tools"></div></article><template id="message-end"></template><div id="typing-status" class="typing-bubble"></div></section><input id="text"></section>';
    const input=document.querySelector('#text'); input.value='작성 중인 초안'; input.focus();
    const old=document.querySelector('[data-message-id=old]');
    reconcileBubbles(document.querySelector('#messages'),[
      currentRoomMessages[0],{id:'new',room_id:'room-1',mine:false,sender:'친구',body:'새 메시지',unread:0}
    ]);
    const draftKept=input.value==='작성 중인 초안' && document.activeElement===input;
    const oldKept=document.querySelector('[data-message-id=old]')===old;
    const newAdded=document.querySelector('[data-message-id=new]')?.textContent.includes('새 메시지');

    const writes=[]; queueAiCheck=()=>{};
    api=async(url,options)=>{writes.push({url,active:JSON.parse(options.body).active})};
    onChatTyping('안녕'); await typingWrites;
    stopTyping(); await typingWrites;
    api=async()=>({typing:['친구'],messages:currentRoomMessages,appointments:[],agreements:[],reflections:[],insights:[]});
    await refreshRoom('room-1');
    const messengerTyping=document.querySelectorAll('#typing-status .typing-dots i').length===3 && document.querySelector('#typing-status')?.textContent.includes('친구님이 입력 중');
    const schedule = appointmentEditorMarkup({id:'plan',date:'2026-11-22 18:00',place:'회의실',title:'회의',fields:[{label:'준비물',value:'발표 자료'}]});
    const scheduleFields = schedule.includes('준비물') && schedule.includes('발표 자료') && schedule.includes('＋ 세부 항목');
    const scheduleCard = viewAppointment({id:'plan',owner_id:'me',date:'2026-11-22 18:00',place:'회의실',title:'회의',fields:[]});
    const scheduleActions = scheduleCard.includes('수정 제안') && scheduleCard.includes('모두에게 삭제');
    const localScheduleTime = localDateTimeValue(new Date(2026,10,22,18,5)) === '2026-11-22T18:05';
    const loginPhoneFormat = formatPhoneNumber('01012345678') === '010-1234-5678';
    data.appointments=[];
    const planAlignment = alignmentCard([{id:'align-1',body:'발표 자료는 내가 준비할게',mine:true,alignment_hint:true,alignment_kind:'plan',alignment_summary:'발표 자료 준비 역할 정하기'}]);
    const planAlignmentVisible = planAlignment.includes('말맞춤 제안 · 계획') && planAlignment.includes('발표 자료 준비 역할 정하기');
    const beforeAlignment = currentRoomMessages;
    const previousPlan = {id:'old-plan',body:'오늘 3시에 모이자',created:10,mine:true,alignment_hint:true};
    const activePlan = {id:'active-plan',body:'내일 4시에 도서관에서 만나자',alignment_summary:'내일 도서관 모임',created:11,mine:true,alignment_hint:true};
    const delayedPlan = {id:'late-plan',body:'앞서 보낸 메시지',created:12,mine:true};
    currentRoomMessages = [previousPlan,activePlan,delayedPlan];
    document.body.innerHTML = '<div id="alignment-slot"></div><input id="text" value="입력 중">';
    updateFragment('#alignment-slot', alignmentCard(currentRoomMessages));
    dismissAlignment(activePlan.id);
    const alignmentDismissedInPlace = !document.querySelector('#alignment-slot').innerHTML && document.querySelector('#text').value === '입력 중';
    delayedPlan.alignment_hint = true;
    const repeated = {...activePlan,id:'repeat-plan',body:'좋아',alignment_summary:'내일 4시에 도서관에서 만나자!',created:13};
    const futureMessages = Array.from({length:16}, (_,i)=>({id:'plain-'+i,body:'다른 채팅',created:14+i,mine:true}));
    const noAlignmentReplay = alignmentCard([...currentRoomMessages,repeated,...futureMessages]) === '';
    const freshPlan = {...activePlan,id:'fresh-plan',body:'모레 6시 회의',alignment_summary:'모레 6시 회의',created:30};
    const newAlignmentVisible = alignmentCard([...currentRoomMessages,repeated,freshPlan]).includes('fresh-plan');
    signedInId='another-user';
    const dismissalIsPrivate = alignmentCard([activePlan]).includes('active-plan');
    signedInId='me';
    currentRoomMessages = beforeAlignment;
    let aiRequestBody=null;
    api=async(url,options)=>{if(url==='/api/ai/check'){aiRequestBody=JSON.parse(options.body);return {verdict:'PASS',source:'quick',info:{level:'none'}}} throw new Error('unexpected')};
    aiPrefetch={text:'오늘 회의 어떻게 할까',result:null,promise:null,timer:null};
    await runAiCheck('오늘 회의 어떻게 할까');
    const quickBeforeSend=aiRequestBody?.phase==='pre_send' && Array.isArray(aiRequestBody.context) && aiRequestBody.context.length>0;
    const manualFlow=conversationPulse().includes('눌러서 분석');
    nav='settings';
    const settingsSelected=rail().includes('class="active" onclick="settings()"');
    document.body.innerHTML='<div class="rooms"><button data-room-id="old"></button><button data-room-id="new"></button></div>';
    updateHomeRoomSummaries([{id:'old',updated:1,last:'old',unread:0},{id:'new',updated:2,last:'new',unread:0}]);
    const newestRoomFirst=document.querySelector('.rooms button')?.dataset.roomId==='new';
    friendIdentityCache={userId:'me',profile:{friend_code:'MZ3C4M',qr_svg:'<svg viewBox="0 0 10 10"></svg>'}};
    openFriendAdd('qr'); await Promise.resolve(); await Promise.resolve();
    const friendCodeVisible = document.querySelector('#friend-code-overview')?.textContent.includes('MZ3C4M');
    const qrVisible = document.querySelector('#my-friend-qr .qr-image svg') !== null;
    const qrCodeParsed = friendCodeFromQr('RETONE-FRIEND:mz3c4m') === 'MZ3C4M';
    showFriendAddPanel('name');
    const exactNameSearchVisible = document.querySelector('#friend-name')?.placeholder.includes('가입할 때 입력한 이름');
    localStorage.removeItem('retone-ai-sensitivity');
    const sensitivity=sensitivityState();
    const strongerAiDefaults=sensitivity.overall===55 && sensitivity.categories['강한 공격 표현']===65 && sensitivity.categories['비꼼·압박 표현']===60;
    document.body.innerHTML='<div class="ai-toggles"></div><div id="settings-app-actions"></div>';
    renderDetailedAiSettings();
    const advanced=document.querySelector('.ai-advanced-settings'); advanced.open=true;
    const group=document.querySelector('.ai-setting-group'); group.open=true;
    const choice=group.querySelector('.ai-choice-row button:last-child');
    saveAiDetail(choice,'강한 공격 표현',choice.textContent);
    const aiPanelStaysOpen=advanced.open && group.open && choice.classList.contains('selected');
    const avatarMarkup=avatarContent('민서','https://example.test/avatar.jpg');
    const roomAvatarVisible=avatarMarkup.includes('<img') && avatarMarkup.includes('avatar.jpg');
    const notice=appointmentNotice([{id:'plan',title:'회의',date:'2099-11-22 18:00',place:'회의실',fields:[]}]);
    const appointmentNoticeVisible=notice.includes('약속 공지') && notice.includes('openAppointmentDetails');
    const pastNotice=appointmentNotice([{id:'past-plan',title:'지난 회의',date:'2020-01-01 18:00',place:'회의실'}]);
    const pastAppointmentVisible=pastNotice.includes('지난 일정') && pastNotice.includes('acknowledgePastAppointment');
    const otherAlignmentHidden=alignmentCard([{id:'align-other',body:'내일 만나자',mine:false,alignment_hint:true,alignment_kind:'appointment'}])==='';
    const publishedClaim = {id:'claim',room_id:'room-1',mine:false,sender:'친구',body:'정부가 올해 지원금 정책을 바꿨다고 발표했대'};
    const searchOnlyClaims = likelyFactualClaim(publishedClaim.body, '중요 정보만') && likelyFactualClaim('소리는 진공에서 전달될 수 없어', '균형 있게') && !likelyFactualClaim('내일 5시에 1번 출구에서 만나자', '중요 정보만') && !likelyFactualClaim('내일 3시로 바뀐 거야?', '민감하게');
    const expires_at = Date.now()+60000;
    const finding = {version:FACT_FINDING_VERSION,status:'clear',expires_at,summary:'원문에서 7%로 확인돼요.',sources:[{url:'https://www.example.org/news?a=1&b=2',title:'공식 안내',note:'기관이 7%라고 밝혔어요.'},{url:'javascript:alert(1)',title:'숨겨야 할 출처'}]};
    let searches = 0;
    let provideResult;
    api=()=>{searches++;return new Promise(resolve=>{provideResult=resolve})};
    const automatic = requestFactFinding(publishedClaim.id);
    const manual = requestFactFinding(publishedClaim.id);
    provideResult(finding);
    await Promise.all([automatic,manual]);
    const sharedFactRequest = searches === 1 && (await requestFactFinding(publishedClaim.id)) === finding;
    const factLinks = factFindingMarkup(finding);
    const readableFactLinks = factLinks.includes('원문에서 7%로 확인돼요.') && factLinks.indexOf('원문에서 7%로 확인돼요.') < factLinks.indexOf('example.org') && factLinks.includes('출처로 확인한 결론') && factLinks.includes('기관이 7%') && factLinks.includes('b=2') && !factLinks.includes('javascript:');
    const noEvidenceMarkup = factFindingMarkup({status:'no_evidence',summary:'근거 없는 결론',sources:[]});
    const noFalseFlag = !messageView(publishedClaim).includes('fact-cue') && noEvidenceMarkup.includes('확인할 만한 출처를 찾지 못했어요') && !noEvidenceMarkup.includes('근거 없는 결론');
    const discussionFinding = {...finding,status:'perspectives',issue:'예산과 접근성을 두고 의견이 달라요.',sources:[
      {url:'https://example.org/proposal',title:'시 공식 발표',kind:'fact'},
      {url:'https://example.org/riders',title:'이용자 의견',note:'접근성을 고려해요.',kind:'perspective'},
      {url:'https://example.org/budget',title:'예산위 의견',note:'운영비를 검토해요.',kind:'perspective'}
    ]};
    const discussion = factFindingMarkup(discussionFinding);
    const incompleteDiscussion = factFindingMarkup({...discussionFinding,summary:'',sources:discussionFinding.sources.slice(0,2)});
    factFindings[publishedClaim.id] = discussionFinding;
    const separatesPerspectives = discussion.includes('확인된 사실') && discussion.includes('의견이 갈리는 지점') && discussion.includes('시 공식 발표') && discussion.includes('예산위 의견') && !messageView(publishedClaim).includes('fact-cue') && incompleteDiscussion.includes('비교할 자료는 충분히 찾지 못했어요') && !incompleteDiscussion.includes('출처로 확인한 결론');
    factFindings[publishedClaim.id] = {...finding,status:'check'};
    const mismatchShown = messageView(publishedClaim).includes('fact-cue needs-check');
    return {draftKept,oldKept,newAdded,writes,scheduleFields,scheduleActions,localScheduleTime,loginPhoneFormat,planAlignmentVisible,alignmentDismissedInPlace,noAlignmentReplay,newAlignmentVisible,dismissalIsPrivate,friendCodeVisible,qrVisible,qrCodeParsed,exactNameSearchVisible,strongerAiDefaults,aiPanelStaysOpen,quickBeforeSend,manualFlow,settingsSelected,newestRoomFirst,messengerTyping,roomAvatarVisible,appointmentNoticeVisible,pastAppointmentVisible,otherAlignmentHidden,searchOnlyClaims,sharedFactRequest,readableFactLinks,noFalseFlag,separatesPerspectives,mismatchShown};
  })()`, context);
  assert.equal(result.draftKept, true);
  assert.equal(result.oldKept, true);
  assert.equal(result.newAdded, true);
  assert.deepEqual(Array.from(result.writes, item=>item.active), [true, false]);
  assert.ok(result.writes.every(item=>item.url==='/api/rooms/room-1/typing'));
  assert.equal(result.scheduleFields, true);
  assert.equal(result.scheduleActions, true);
  assert.equal(result.localScheduleTime, true);
  assert.equal(result.loginPhoneFormat, true);
  assert.equal(result.planAlignmentVisible, true);
  assert.equal(result.alignmentDismissedInPlace, true);
  assert.equal(result.noAlignmentReplay, true);
  assert.equal(result.newAlignmentVisible, true);
  assert.equal(result.dismissalIsPrivate, true);
  assert.equal(result.searchOnlyClaims, true);
  assert.equal(result.sharedFactRequest, true);
  assert.equal(result.readableFactLinks, true);
  assert.equal(result.noFalseFlag, true);
  assert.equal(result.separatesPerspectives, true);
  assert.equal(result.mismatchShown, true);
  assert.equal(result.friendCodeVisible, true);
  assert.equal(result.qrVisible, true);
  assert.equal(result.qrCodeParsed, true);
  assert.equal(result.exactNameSearchVisible, true);
  assert.equal(result.strongerAiDefaults, true);
  assert.equal(result.aiPanelStaysOpen, true);
  assert.equal(result.quickBeforeSend, true);
  assert.equal(result.manualFlow, true);
  assert.equal(result.settingsSelected, true);
  assert.equal(result.newestRoomFirst, true);
  assert.equal(result.messengerTyping, true);
  assert.equal(result.roomAvatarVisible, true);
  assert.equal(result.appointmentNoticeVisible, true);
  assert.equal(result.pastAppointmentVisible, true);
  assert.equal(result.otherAlignmentHidden, true);
  const sensitivityCheck = await vm.runInContext(`(async()=>{
    const apiBefore = api;
    const previousSettings = sensitivityState();
    const previousMode = aiIntervention;
    const text = '계속 재촉하는 것처럼 들릴 수도 있어';
    const requests = [];
    let completeFirstCheck;
    api = async (url, options) => {
      if (url === '/api/ai/check') {
        const sensitivity = JSON.parse(options.body).tone_sensitivity;
        requests.push(sensitivity);
        if (sensitivity === 55) return new Promise(resolve => {completeFirstCheck = resolve;});
        return {verdict:'WARN',source:'ai'};
      }
      if (url.includes('?tone_sensitivity=')) return {requestedUrl:url,verdict:'PASS'};
      if (options.method === 'PATCH') return {};
      throw new Error('Unexpected sensitivity request');
    };
    try {
      await setOverallSensitivity(55);
      const firstCheck = checkForSend(text);
      await setOverallSensitivity(56);
      const second = await checkForSend(text);
      completeFirstCheck({verdict:'PASS',source:'ai'});
      const first = await firstCheck;
      const reused = await checkForSend(text);
      let contextUrl;
      api = async url => {contextUrl = url; return {verdict:'PASS'};};
      await queueContextToneCheck(roomId, 'sensitivity-message');
      saveRoomAiConfig({mode:'light',checks:{}});
      const light = toneSensitivity();
      saveRoomAiConfig({mode:'careful',checks:{tone:false}});
      const disabled = toneSensitivity();
      saveRoomAiConfig({mode:'inherit',checks:{}});
      return {requests, first:first.verdict,second:second.verdict,reused:reused.verdict,contextUrl,light,disabled};
    } finally {
      aiIntervention = previousMode;
      saveSensitivity(previousSettings);
      api = apiBefore;
    }
  })()`, context);
  assert.deepEqual(Array.from(sensitivityCheck.requests), [55, 56]);
  assert.equal(sensitivityCheck.first, 'PASS');
  assert.equal(sensitivityCheck.second, 'WARN');
  assert.equal(sensitivityCheck.reused, 'WARN');
  assert.match(sensitivityCheck.contextUrl, /[?]tone_sensitivity=56$/);
  assert.equal(sensitivityCheck.light, 0);
  assert.equal(sensitivityCheck.disabled, 0);
  const warningKind = vm.runInContext(`(()=>{
    const previousPending = pendingSend;
    const originalSend = sendApproved;
    let sends = 0;
    const info = {level:'check',note:'지원금 발표 원문을 확인해 보세요.',queries:['정부 지원금']};
    sendApproved = () => { sends += 1; };
    try {
      pendingSend = {body:'아니 미친 어쩌라는 거야 우리 다 이미 왔잖아'};
      showCheckResult({verdict:'WARN',trigger:'미친 어쩌라는',source:'dictionary',info});
      const tone = document.querySelector('.ai-check')?.textContent;
      closePopup();
      showCheckResult({verdict:'PASS',source:'cache',info:{level:'none',queries:[]}});
      pendingSend = {body:'정부가 올해 지원금 확정안을 발표했대'};
      showCheckResult({verdict:'PASS',source:'ai',info});
      const source = document.querySelector('.ai-check h2')?.textContent;
      closePopup();
      return {tone,source,sends};
    } finally {
      sendApproved = originalSend;
      pendingSend = previousPending;
    }
  })()`, context);
  assert.match(warningKind.tone, /AI로 표현 바꾸기/);
  assert.doesNotMatch(warningKind.tone, /출처를 함께/);
  assert.equal(warningKind.source, '출처를 함께 적어볼까요?');
  assert.equal(warningKind.sends, 1);
  const agreementChecks = await vm.runInContext(`(async()=>{
    const draft = '내가 쓰던 내용';
    document.body.innerHTML = '<div id="appointment-notice-slot"></div><div id="agreements-slot"></div><input id="text" value="'+draft+'"><span id="ai-status"></span>';
    roomId = 'room-1';
    const starter = {id:'agreement-1',room_id:roomId,task:'발표 연습',assignee:'팀원',deadline:'2026-12-08 17:00',version:1,can_edit:false,my_confirmed_version:null,suggestions:[]};
    data.agreements = [starter];
    renderAgreementSlots(roomId);
    const originalMarkup = document.querySelector('#agreements-slot').innerHTML;
    const requests = [];
    api=async(url,options)=>{
      const body = JSON.parse(options.body);
      requests.push({url,body,method:options.method});
      return url.endsWith('/confirm') ? {...starter,my_confirmed_version:1} : {...starter,...body,version:2,can_edit:true};
    };
    await answerAgreement(starter.id,'confirm',document.querySelector('.agreement-confirm'));
    const pinnedOnly = !document.querySelector('#agreements-slot').innerHTML && !!document.querySelector('.agreement-notice') && document.querySelector('#text').value===draft;
    data.agreements = [starter];
    renderAgreementSlots(roomId);
    const stillPendingForOther = !!document.querySelector('.agreement-confirm') && !document.querySelector('.agreement-notice') && !originalMarkup.includes('agreement-progress');
    openAgreementDetails(starter.id);
    const nonOwner = !document.querySelector('.agreement-detail').textContent.includes('공동 확인 수정');
    closePopup();
    const suggestions = [{author:'팀원 1',text:'오후 6시 제안',mine:false},{author:'팀원 2',text:'담당자를 바꿔요',mine:false}];
    data.agreements = [{...starter,can_edit:true,suggestions:suggestions}];
    openAgreementDetails(starter.id);
    const ownerSeesBoth = document.querySelectorAll('.agreement-revision-note li').length === 2 && document.querySelector('.agreement-detail').textContent.includes('공동 확인 수정');
    closePopup();
    editAgreement(starter.id);
    const editor = document.querySelector('.agreement-editor');
    const autofilled = editor.querySelector('#deadline').value === '2026-12-08T17:00';
    editor.querySelector('#deadline').value = '2026-12-08T18:00';
    await saveAgreement({preventDefault(){},currentTarget:editor});
    const updateSaved = requests[1].method === 'PATCH' && requests[1].body.version === 1 && data.agreements[0].deadline === '2026-12-08 18:00';
    data.agreements = [{...data.agreements[0],my_confirmed_version:1}];
    const reviewPinned = !agreementMarkup(roomId) && agreementNotice(roomId).includes('다시 확인');
    return {pinnedOnly,stillPendingForOther,nonOwner,ownerSeesBoth,autofilled,updateSaved,reviewPinned};
  })()`, context);
  for (const [name, passed] of Object.entries(agreementChecks)) assert.equal(passed, true, name);
  assert.ok((source.match(/id="auth-phone" inputmode="numeric" maxlength="13" autocomplete="tel" oninput="formatPhoneInput\(this\)" placeholder="010-1234-5678"/g) || []).length >= 2);
  assert.match(roomCss, /#reply-slot:not\(:empty\).*grid-column:\s*1\s*\/\s*-1/s);
  assert.match(roomCss, /\.appointment-notice-slot:empty\s*\{[^}]*display:\s*block[^}]*padding:\s*0/s);
  assert.match(roomCss, /@keyframes messengerTyping/);
  assert.match(roomCss, /layout > \.rail[\s\S]*display:\s*flex\s*!important/);
  assert.match(authCss, /label>\.password-field\{margin-top:7px\}/);
  assert.match(authCss, /password-requirements\{grid-template-columns:repeat\(2/);
  assert.match(source, /async function decodeFriendQr/);
  assert.match(source, /jsqr@1\.4\.0/);
  assert.match(source, /r\.is_group \|\| r\.has_messages/);
  assert.match(source, /async function confirmResetAvatar/);
  assert.doesNotMatch(source, /연결됨/);
  console.log('Frontend regressions passed: reply layout, messenger typing, navigation and recent-room ordering.');
}

main().catch(error=>{ console.error(error); process.exitCode=1; });
