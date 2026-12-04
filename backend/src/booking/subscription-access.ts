import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Environment, SignedDataVerifier, JWSTransactionDecodedPayload } from '@apple/app-store-server-library';
import { HttpException } from '@nestjs/common';
import { StoreService } from '../store/store.service';

export function subscriptionAccess(doc:any, now=Date.now()) {
  const stripe=doc?.billing, apple=doc?.appleSubscription;
  const pro=doc?.bookingPro===true;
  const appleActive=!!apple && !apple.revoked && apple.expiresDate>now && product.test(apple.productId);
  const stripeActive=['active','trialing'].includes(stripe?.status) &&
    (!stripe.currentPeriodEnd || Date.parse(stripe.currentPeriodEnd)>now);
  const applePremium = appleActive && apple.productId.includes('.Premium.');
  const stripePremium = stripeActive && stripe.tier === 'Premium';
  const source = pro ? 'pro' : applePremium ? 'apple' : stripePremium ? 'stripe' :
    appleActive ? 'apple' : stripeActive ? 'stripe' : 'none';
  const tier = pro || applePremium || stripePremium ? 'Premium' : source === 'none' ? 'Base' : 'Advanced';
  return {canHostBookings:source!=='none',tier,source,
    interval:source==='apple'?(apple.productId.endsWith('.Yearly')?'yearly':'monthly'):source==='stripe'?stripe.plan:null,
    expiresAt:source==='apple'?new Date(apple.expiresDate).toISOString():source==='stripe'?stripe.currentPeriodEnd:null};
}

export async function hostAccess(store:StoreService, id:string) {
  return subscriptionAccess(await store.getJSON(store.keys.principal(id))).canHostBookings;
}

const product=/^Cloud\.Calendars\.(Advanced|Premium)\.(Monthly|Yearly)$/;
let verifier: SignedDataVerifier;
function appleVerifier() {
  // Apple PKI, https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
  return verifier ??= new SignedDataVerifier([readFileSync(join(__dirname,'../../data/AppleRootCA-G3.cer'))],
    true,Environment.PRODUCTION,'Deksan.CalendarASD',6744690319);
}
export function accountToken(id:string) {
  const b=createHash('sha256').update('cloud-calendars:storekit:'+id).digest().subarray(0,16);
  b[6]=(b[6]&15)|80; b[8]=(b[8]&63)|128;
  return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, '$1-$2-$3-$4-$5');
}
function invalid():never {throw new HttpException({error:'Invalid transaction.'},400)}
async function verifyTransaction(signed:string) {
  if(typeof signed!=='string'||!signed||signed.length>32000) invalid();
  try {return await appleVerifier().verifyAndDecodeTransaction(signed)} catch {invalid()}
}
export async function syncApple(store:StoreService, actor:string, signed:string) {
  return applyVerifiedTransaction(store,actor,await verifyTransaction(signed));
}
export async function appleNotification(store:StoreService,signed:string) {
  if(typeof signed!=='string'||!signed||signed.length>96000) invalid();
  let notification;
  try {notification=await appleVerifier().verifyAndDecodeNotification(signed)} catch {invalid()}
  const tx=notification.data?.signedTransactionInfo;
  if(tx) await applyVerifiedTransaction(store,null,await verifyTransaction(tx));
  return {received:true};
}

// The first signed restore binds older purchases without an appAccountToken.
// A renewal, refund or device restore must never transfer ownership.
export async function applyVerifiedTransaction(store:StoreService,actor:string|null,tx:JWSTransactionDecodedPayload) {
  const {originalTransactionId,productId,expiresDate,signedDate}=tx;
  if(!originalTransactionId || !/^\d+$/.test(originalTransactionId) || !productId || !product.test(productId) ||
     !Number.isSafeInteger(expiresDate)||!Number.isSafeInteger(signedDate)||!tx.transactionId ||
     tx.environment!==Environment.PRODUCTION || tx.bundleId!=='Deksan.CalendarASD') invalid();
  const binding='idx/apple-subscription/'+originalTransactionId+'.json';
  if(actor && tx.appAccountToken && tx.appAccountToken.toLowerCase()!==accountToken(actor)) invalid();
  if(actor && expiresDate>Date.now() && !tx.revocationDate && !tx.isUpgraded)
    await store.putJSONIfAbsent(binding,{principalId:actor});
  const id=(await store.getJSON(binding))?.principalId;
  if(!id && !actor) return;
  if(!id || (actor && actor!==id)) throw new HttpException({error:'Subscription unavailable.'},409);
  const key=store.keys.principal(id);
  for(let i=0;i<5;i++){
    const row=await store.getJSONWithETag(key);
    if(!row) invalid();
    const old=row.value.appleSubscription;
    const revoked=!!tx.revocationDate || !!tx.isUpgraded;
    if(old && (old.signedDate>signedDate ||
        (old.signedDate===signedDate && (old.revoked || !revoked)) ||
        (old.transactionId!==tx.transactionId && old.expiresDate>Date.now() && (revoked || expiresDate<=Date.now()))))
      return subscriptionAccess(row.value);
    const doc={...row.value,appleSubscription:{originalTransactionId,transactionId:tx.transactionId,productId,expiresDate,signedDate,revoked}};
    if(await store.putJSONIfMatch(key,doc,row.etag)) return subscriptionAccess(doc);
  }
  throw new HttpException({error:'Try Again'},409);
}
