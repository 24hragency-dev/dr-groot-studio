export function publishIntent(text){
 const s=String(text||'').trim().replace(/[.!]+$/,'');
 if(/\b(?:do not|don't|never|not yet|cancel)\b/i.test(s))return null;
 if(/^(?:(?:ok|okay|yes)[, ]+)?approv(?:e|ed)(?:\s+(?:it|this|the video|this video))?$/i.test(s))return 'approve';
 if(/^(?:please\s+)?(?:(?:done[, ]+)?send\s+(?:it\s+)?for\s+post(?:ing)?|(?:post|publish)(?:\s+(?:it|this|the video|this video))?(?:\s+now)?)$/i.test(s))return 'publish_now';
 if(/^(?:please\s+)?(?:send|resend|show)(?:\s+me)?\s+(?:the\s+|this\s+|my\s+)?(?:final\s+|edited\s+)?(?:video|preview)$/i.test(s))return 'send_video';
 return null;
}
