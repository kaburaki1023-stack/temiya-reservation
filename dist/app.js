const {products:PRODUCTS,pickupTimes:PICKUP_TIMES,dailyOrderLimit:DAILY_ORDER_LIMIT}=window.TEMIYA_RESERVATION_CONFIG;
// 本番では予約APIから日別受付件数を取得し、DAILY_ORDER_LIMITと照合します。
// 現在は実データがないため、残り枠表示や受付終了判定には使用しません。
const newRequestKey=()=>crypto.randomUUID();
const state={step:1,quantities:Object.fromEntries(PRODUCTS.map(p=>[p.id,0])),date:'',time:'',customer:{},payment:'cash',reservationId:'',reservationNumber:'',cancellationToken:'',requestKey:newRequestKey()};
const $=s=>document.querySelector(s); const $$=s=>[...document.querySelectorAll(s)];
const yen=n=>`¥${n.toLocaleString('ja-JP')}`;
const escapeHtml=value=>String(value).replace(/[&<>'"]/g,char=>({
 '&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'
}[char]));
const localISO=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays=(date,days)=>{const d=new Date(date);d.setHours(12,0,0,0);d.setDate(d.getDate()+days);return d};
const selectedProducts=()=>PRODUCTS.filter(p=>state.quantities[p.id]>0);
const totalCount=()=>PRODUCTS.reduce((n,p)=>n+state.quantities[p.id],0);
const totalPrice=()=>PRODUCTS.reduce((n,p)=>n+p.price*state.quantities[p.id],0);
const requiredReserveDays=()=>Math.max(...selectedProducts().map(p=>p.reserveDays),0);
const requiredCancelDays=()=>Math.max(...selectedProducts().map(p=>p.cancelDays),0);
const formatDate=(iso,withYear=true)=>{const d=new Date(`${iso}T12:00:00`);return new Intl.DateTimeFormat('ja-JP',{year:withYear?'numeric':undefined,month:'long',day:'numeric',weekday:'short'}).format(d)};
let toastTimer;
function showToast(message){const toast=$('#toast');toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),3200)}

function renderProducts(){
 const root=$('#productLists'); root.innerHTML='';
 ['オードブル','単品'].forEach(category=>{
  const section=document.createElement('section');section.className='category';section.innerHTML=`<h2 class="category-title">${category}</h2>`;
  PRODUCTS.filter(p=>p.category===category).forEach(p=>{
   const card=document.createElement('article');card.className='product-card';
   const image=p.image.startsWith('./')
    ? `<div class="product-image has-image"><img src="${p.image}" alt="${p.name}" /></div>`
    : `<div class="product-image ${p.image}" role="img" aria-label="${p.name}の商品写真準備中"></div>`;
   card.innerHTML=`${image}<div class="product-info"><h3>${p.name}</h3><div class="price">${yen(p.price)}</div><p class="product-rule">予約：受取日の${p.reserveDays}日前まで<br>キャンセル：受取日の${p.cancelDays}日前まで</p><div class="counter" aria-label="${p.name}の数量"><button type="button" data-change="-1" data-id="${p.id}" aria-label="数量を減らす">−</button><span id="qty-${p.id}">0</span><button type="button" data-change="1" data-id="${p.id}" aria-label="数量を増やす">＋</button></div></div>`;
   section.append(card);
  });root.append(section);
 });
 root.addEventListener('click',e=>{const b=e.target.closest('[data-change]');if(!b)return;const id=b.dataset.id;state.quantities[id]=Math.max(0,Math.min(20,state.quantities[id]+Number(b.dataset.change)));$(`#qty-${id}`).textContent=state.quantities[id];updateBar()});
}
function updateBar(){const count=totalCount();$('#itemCount').textContent=`${count}点`;$('#totalPrice').textContent=`合計 ${yen(totalPrice())}`;$('#nextButton').disabled=state.step===1&&count===0}
function renderTimes(){
 $('#timeGrid').innerHTML=PICKUP_TIMES.map(t=>`<button type="button" class="time-button ${state.time===t?'selected':''}" data-time="${t}" aria-pressed="${state.time===t}">${t}</button>`).join('');
}
function prepareDateStep(){
 const days=requiredReserveDays();const min=addDays(new Date(),days);const input=$('#pickupDate');input.min=localISO(min);
 $('#deadlineLead').textContent=`ご注文の商品は、受取日の${days}日前までご予約いただけます。`;
 if(state.date&&state.date<input.min){state.date='';input.value=''}else input.value=state.date;
 renderTimes();
}
function validateDateStep(){
 state.date=$('#pickupDate').value;let ok=true;$('#dateError').textContent='';$('#timeError').textContent='';
 if(!state.date){$('#dateError').textContent='受取日を選択してください。';ok=false}
 else if(state.date<$('#pickupDate').min){$('#dateError').textContent=`${formatDate($('#pickupDate').min)}以降をお選びください。`;ok=false}
 if(!state.time){$('#timeError').textContent='受取時間を選択してください。';ok=false}return ok;
}
function validateCustomer(){let ok=true;[['name','お名前を入力してください。'],['phone','電話番号を入力してください。'],['email','メールアドレスを入力してください。']].forEach(([id,msg])=>{const el=$(`#${id}`);const value=el.value.trim();const err=el.parentElement.querySelector('.field-error');err.textContent='';if(!value){err.textContent=msg;ok=false}else if(id==='phone'){const digits=value.replace(/\D/g,'');if(!/^[0-9()＋+\-\s]+$/.test(value)||digits.length<10||digits.length>11){err.textContent='電話番号の形式をご確認ください。';ok=false}}else if(id==='email'&&!/^\S+@\S+\.\S+$/.test(value)){err.textContent='メールアドレスの形式をご確認ください。';ok=false}});if(ok)state.customer={name:$('#name').value.trim(),phone:$('#phone').value.trim(),email:$('#email').value.trim(),notes:$('#notes').value.trim()};return ok}
function cancelDeadline(){return localISO(addDays(new Date(`${state.date}T12:00:00`),-requiredCancelDays()))}
function renderConfirmation(){
 const products=selectedProducts().map(p=>`<div class="summary-row"><span>${p.name} × ${state.quantities[p.id]}</span><span>${yen(p.price*state.quantities[p.id])}</span></div>`).join('');
 const pay='受け取り時に現金払い';
 $('#confirmation').innerHTML=`<section class="summary-section"><h2>ご注文の商品</h2>${products}</section><section class="summary-section"><h2>お受け取り</h2><div class="summary-row"><span>${formatDate(state.date)}</span><span>${state.time}</span></div></section><section class="summary-section"><h2>お客様情報</h2><div>${escapeHtml(state.customer.name)}</div><div>${escapeHtml(state.customer.phone)}</div><div>${escapeHtml(state.customer.email)}</div>${state.customer.notes?`<p>${escapeHtml(state.customer.notes)}</p>`:''}</section><section class="summary-section"><h2>お支払い方法</h2><div>${pay}</div></section><div class="summary-total"><strong>合計</strong><strong>${yen(totalPrice())}</strong></div><div class="cancel-deadline">キャンセル受付期限<br><strong>${formatDate(cancelDeadline())}まで</strong></div><p class="confirm-note">予約を確定すると、ご入力いただいた内容で予約を受け付けます。確認メールは現在送信していないため、完了画面の予約番号をお控えください。</p>`;
}
function setStep(step){state.step=step;$$('.step').forEach(s=>s.classList.toggle('active',Number(s.dataset.step)===step));const tracked=Math.min(step,5);$$('.progress li').forEach((li,i)=>{li.classList.toggle('active',i===tracked-1);li.classList.toggle('done',i<tracked-1)});$('#progressFill').style.width=`${(tracked-1)*25}%`;$('.progress').hidden=step>=6;$('#bottomBar').hidden=step>=6;$('#backButton').style.visibility=step===1?'hidden':'visible';$('#nextButton').textContent=step===5?'予約を確定する':'次へ';if(step===2)prepareDateStep();if(step===5)renderConfirmation();updateBar();scrollTo({top:0,behavior:'smooth'})}
function reservationPayload(){return {requestKey:state.requestKey,customer:{name:state.customer.name,phone:state.customer.phone,email:state.customer.email},pickupDate:state.date,pickupTime:state.time,paymentMethod:state.payment,notes:state.customer.notes||'',items:selectedProducts().map(product=>({productId:product.id,quantity:state.quantities[product.id]}))}}
async function completeReservation(){
 const button=$('#nextButton');button.disabled=true;button.textContent='送信中…';
 try{
  const result=await window.TemiyaReservationApi.saveReservation(reservationPayload());
  if(result.mode==='live'){
   state.reservationId=result.reservationId;
   state.reservationNumber=result.reservationNumber;
   state.cancellationToken=result.cancellationToken;
   $('#completionNote').innerHTML='確認メールは送信されません。<br><strong>この画面を保存してください。</strong>';
  }else{
   const mmdd=state.date.slice(5).replace('-','');const seed=String((totalCount()*17+Number(state.time.slice(0,2))*3+Number(state.time.slice(3)))%999).padStart(3,'0');state.reservationNumber=`T-${mmdd}-${seed}`;
   $('#completionNote').innerHTML='確認メールは本番版で送信されます。<br>この画面はプロトタイプです。';
  }
  const items=selectedProducts().map(p=>`<div class="summary-row"><span>${p.name} × ${state.quantities[p.id]}</span><span>${yen(p.price*state.quantities[p.id])}</span></div>`).join('');
  $('#reservationNumber').textContent=state.reservationNumber;
  $('#completionMessage').innerHTML=`${formatDate(state.date,false)} ${state.time}<br>Temiyaにてお待ちしております。`;
  $('#completionSummary').innerHTML=`<section class="summary-section"><h2>ご注文内容</h2>${items}</section><section class="summary-section"><h2>お受け取り</h2><div>${formatDate(state.date)} ${state.time}</div><div>沖縄県沖縄市高原5-1-47</div></section><section class="summary-section"><h2>お支払い</h2><div>受け取り時に現金払い</div></section><div class="summary-total"><strong>合計</strong><strong>${yen(totalPrice())}</strong></div>`;
  setStep(6);
 }catch(error){showToast(error.message||'予約を保存できませんでした。時間をおいてお試しください。');button.disabled=false;button.textContent='予約を確定する'}
}
function resetOrder(){state.step=1;PRODUCTS.forEach(p=>state.quantities[p.id]=0);state.date='';state.time='';state.customer={};state.payment='cash';state.reservationId='';state.reservationNumber='';state.cancellationToken='';state.requestKey=newRequestKey();$$('input,textarea').forEach(el=>el.value='');PRODUCTS.forEach(p=>$(`#qty-${p.id}`).textContent='0');$('.progress').hidden=false;$('#bottomBar').hidden=false;setStep(1)}
function showCancelPage(){const deadline=cancelDeadline();const allowed=localISO(new Date())<=deadline;$('#cancelContent').innerHTML=`<div class="cancel-card"><div class="summary-row"><span>ご予約番号</span><strong>${state.reservationNumber}</strong></div><div class="summary-row"><span>お受け取り</span><span>${formatDate(state.date,false)} ${state.time}</span></div><p>${allowed?'この予約をキャンセルしますか？': 'オンラインでのキャンセル受付期間を終了しております。InstagramのDMからお問い合わせください。'}</p>${allowed?'<button class="danger-button" id="cancelReservation">キャンセルする</button>':''}</div>`;setStep(7);$('#cancelReservation')?.addEventListener('click',async()=>{const button=$('#cancelReservation');button.disabled=true;button.textContent='処理中…';try{await window.TemiyaReservationApi.cancelReservation(state.reservationId,state.cancellationToken);$('#cancelContent').innerHTML='<div class="cancel-card"><h2>キャンセルが完了しました。</h2><p>予約データをキャンセル済みに更新しました。キャンセル確認メールは送信されません。</p></div>'}catch(error){showToast(error.message||'予約をキャンセルできませんでした。');button.disabled=false;button.textContent='キャンセルする'}})}

renderProducts();renderTimes();updateBar();
if(document.modelContext?.registerTool){
 document.modelContext.registerTool({name:'prepare_temiya_order',title:'Temiyaの注文を準備',description:'商品IDと数量をまとめて設定し、画面の商品選択と合計を更新します。予約確定は行いません。',inputSchema:{type:'object',properties:{items:{type:'array',items:{type:'object',properties:{productId:{type:'string',enum:PRODUCTS.map(p=>p.id)},quantity:{type:'integer',minimum:0,maximum:20}},required:['productId','quantity'],additionalProperties:false}}},required:['items'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute(input){if(!input||!Array.isArray(input.items))throw new Error('itemsが必要です');const next={...state.quantities};input.items.forEach(item=>{if(!PRODUCTS.some(p=>p.id===item.productId)||!Number.isInteger(item.quantity)||item.quantity<0||item.quantity>20)throw new Error('商品または数量が正しくありません');next[item.productId]=item.quantity});state.quantities=next;PRODUCTS.forEach(p=>{const el=$(`#qty-${p.id}`);if(el)el.textContent=state.quantities[p.id]});setStep(1);return {status:'prepared',itemCount:totalCount(),totalPrice:totalPrice()}}});
}
$('#timeGrid').addEventListener('click',e=>{const b=e.target.closest('[data-time]');if(!b)return;state.time=b.dataset.time;renderTimes();$('#timeError').textContent=''});
$('#pickupDate').addEventListener('change',e=>{state.date=e.target.value;$('#dateError').textContent=''});
$('#nextButton').addEventListener('click',()=>{if(state.step===1&&totalCount()===0)return;if(state.step===2&&!validateDateStep())return;if(state.step===3&&!validateCustomer())return;if(state.step===5){void completeReservation();return}setStep(state.step+1)});
$('#backButton').addEventListener('click',()=>setStep(Math.max(1,state.step-1)));
$('#newOrder').addEventListener('click',resetOrder);$('#showCancelDemo').addEventListener('click',showCancelPage);
