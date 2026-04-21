/**
 * Keen Analytics Worker
 *
 * 职责：
 * 1. HTMLRewriter —— 在 HTML 响应中自动注入 keen 初始化脚本
 * 2. /keen-loader.js —— 提供客户端 SDK（pageView + 预留 event）
 * 3. /__keen/track —— 代理端点，隐藏 keen write key
 *
 * 部署方式：Cloudflare Workers + Assets（或纯 Worker 反向代理）
 */

// ===== 客户端 SDK（keen-loader.js）=====
const KEEN_LOADER_JS = `(function(g){
  const PID=g.__KEEN_PROJECT_ID__,WKEY=g.__KEEN_WRITE_KEY__,PROXY=g.__KEEN_PROXY__;
  const CONFIG=g.__KEEN_CONFIG__||{};
  if(!PID||!WKEY)return;

  // ----- 访客/会话 ID 管理 -----
  let visitorId=localStorage.getItem('__keen_visitor_id');
  if(!visitorId){
    visitorId='visitor-'+Math.random().toString(36).substring(2)+Date.now().toString(36);
    localStorage.setItem('__keen_visitor_id',visitorId);
  }

  let sessionId=sessionStorage.getItem('__keen_session_id');
  if(!sessionId){
    sessionId='session-'+Math.random().toString(36).substring(2)+Date.now().toString(36);
    sessionStorage.setItem('__keen_session_id',sessionId);
  }

  const isReturnVisit=!!localStorage.getItem('__keen_has_visited');
  localStorage.setItem('__keen_has_visited','1');

  // ----- UTM 参数解析 -----
  function parseUtmParams(){
    var params=new URLSearchParams(location.search);
    var utm={};
    ['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].forEach(function(k){
      var v=params.get(k);
      if(v)utm[k]=v;
    });
    return utm;
  }

  let lastPath='';

  // ----- 核心发送逻辑 -----
  function send(event,props){
    var payload={
      // Keen 事件名
      event:event,

      // Keen addons（服务端自动处理）
      keen:{
        addons:[
          {name:'keen:ip_to_geo',input:{ip:'ip_address'},output:'ip_geo_info'},
          {name:'keen:ua_parser',input:{ua_string:'user_agent'},output:'parsed_user_agent'}
        ]
      },

      // 浏览器可获取的字段
      is_multipage:CONFIG.is_multipage!==undefined?CONFIG.is_multipage:false,
      ip_address:'\${keen.ip}',
      user_agent:'\${keen.user_agent}',
      raw_user_agent:navigator.userAgent,
      host:location.host,
      referrer:document.referrer||'',
      normalized_referrer:document.referrer||'',
      referrer_host:(function(){try{return document.referrer?new URL(document.referrer).host:'';}catch(e){return '';}})(),
      utm_params:parseUtmParams(),
      visitorId:visitorId,
      sessionId:sessionId,
      isReturnVisit:isReturnVisit,

      // 站点配置字段（占位或实际值）
      page_uid:CONFIG.page_uid||'',
      pageId:CONFIG.pageId||0,
      userId:CONFIG.userId||0,
      permalink:CONFIG.permalink||'',
      membership:CONFIG.membership||'',
      createdAt:CONFIG.createdAt||'',
      strikinglyBranding:CONFIG.strikinglyBranding!==undefined?CONFIG.strikinglyBranding:false,
      visitorGeoInfo:{},
      sharding:true,

      // 事件特定字段 + Keen 要求字段
      ...props,
      timestamp:new Date().toISOString()
    };

    fetch(PROXY||('https://api.keen.io/3.0/projects/'+PID+'/events/'+event),{
      method:'POST',
      headers:{'Authorization':WKEY,'Content-Type':'application/json'},
      body:JSON.stringify(payload)
    }).catch(function(){});
  }

  // ----- pageView（全自动）-----
  function trackPageView(){
    var p=location.pathname+location.search;
    if(p===lastPath)return;
    lastPath=p;
    send('page_view',{
      page_name:document.title||'unknown',
      page_path:location.pathname,
      page_url:location.href,
      page_search:location.search,
      page_hash:location.hash
    });
  }

  // ----- 通用 event 监听（data-track-event）-----
  function initEventTracking(){
    document.addEventListener('click',function(e){
      var el=e.target.closest('[data-track-event]');
      if(!el)return;
      var eventName=el.dataset.trackEvent;
      var props={element:el.tagName.toLowerCase()};
      Object.keys(el.dataset).forEach(function(k){
        if(k==='trackEvent')return;
        if(k.indexOf('track')===0){
          var field=k.replace('track','').replace(/[A-Z]/g,function(m){return'_'+m.toLowerCase();}).slice(1);
          props[field]=el.dataset[k];
        }
      });
      send(eventName,props);
    });
  }

  // ----- 暴露全局 API -----
  g.KeenLoader={
    init:function(){
      var oPush=history.pushState,oReplace=history.replaceState;
      history.pushState=function(){
        oPush.apply(this,arguments);
        requestAnimationFrame(trackPageView);
      };
      history.replaceState=function(){
        oReplace.apply(this,arguments);
        requestAnimationFrame(trackPageView);
      };
      window.addEventListener('popstate',trackPageView);
      window.addEventListener('hashchange',trackPageView);
      if(document.readyState==='complete'){
        trackPageView();
      }else{
        window.addEventListener('load',trackPageView);
      }
      initEventTracking();
    },
    track:function(eventName,properties){
      send(eventName,properties||{});
    }
  };
})(window);`;

// ===== HTMLRewriter 注入器 =====
class HeadInjector {
  constructor(script) {
    this.script = script;
  }
  element(element) {
    element.append(this.script, { html: true });
  }
}

// ===== 构建初始化脚本 =====
function buildInitScript(env) {
  const projectId = env.KEEN_PROJECT_ID || '';
  const writeKey = env.KEEN_WRITE_KEY || '';

  // 站点配置（从 vars 读取，未配置则使用占位符）
  const keenConfig = JSON.stringify({
    is_multipage: env.KEEN_IS_MULTIPAGE === 'true',
    page_uid: env.KEEN_PAGE_UID || '',
    pageId: parseInt(env.KEEN_PAGE_ID || '0', 10),
    userId: parseInt(env.KEEN_USER_ID || '0', 10),
    permalink: env.KEEN_PERMALINK || '',
    membership: env.KEEN_MEMBERSHIP || '',
    createdAt: env.KEEN_CREATED_AT || '',
    strikinglyBranding: env.KEEN_BRANDING === 'true',
  });

  return `<script>
window.__KEEN_PROJECT_ID__='${projectId}';
window.__KEEN_WRITE_KEY__='${writeKey}';
window.__KEEN_PROXY__='/__keen/track';
window.__KEEN_CONFIG__=${keenConfig};
</script><script src="/keen-loader.js"></script><script>window.KeenLoader&&window.KeenLoader.init();</script>`;
}

// ===== Keen 代理端点 =====
async function handleTrackProxy(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  try {
    const body = await request.json();
    const { event, ...properties } = body;

    if (!event) {
      return new Response(JSON.stringify({ error: 'Missing event name' }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // 本地调试：如果密钥是默认值，返回 mock 成功
    const isDevKey = !env.KEEN_PROJECT_ID ||
      env.KEEN_PROJECT_ID === 'your_keen_project_id' ||
      env.KEEN_PROJECT_ID === 'dev_project_id';

    if (isDevKey) {
      console.log('[KEEN DEV] Mock track:', event, properties);
      return new Response(
        JSON.stringify({ success: true, mock: true, event, properties }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    const keenUrl =
      'https://api.keen.io/3.0/projects/' +
      env.KEEN_PROJECT_ID +
      '/events/' +
      encodeURIComponent(event);

    const keenResponse = await fetch(keenUrl, {
      method: 'POST',
      headers: {
        Authorization: env.KEEN_WRITE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(properties),
    });

    if (!keenResponse.ok) {
      const keenError = await keenResponse.text();
      console.error('[KEEN ERROR]', keenResponse.status, keenError);
      return new Response(
        JSON.stringify({
          success: false,
          keen_status: keenResponse.status,
          keen_error: keenError,
          sent_event: event,
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }
}

// ===== Worker 入口 =====
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. keen track 代理
    if (url.pathname === '/__keen/track') {
      return handleTrackProxy(request, env);
    }

    // 2. keen-loader.js
    if (url.pathname === '/keen-loader.js') {
      return new Response(KEEN_LOADER_JS, {
        headers: {
          'Content-Type': 'application/javascript',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
      });
    }

    // 3. HTMLRewriter 注入（生产环境有 env.ASSETS）
    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) {
        return response;
      }

      const initScript = buildInitScript(env);
      return new HTMLRewriter()
        .on('head', new HeadInjector(initScript))
        .transform(response);
    }

    // 4. 本地调试兜底（无 env.ASSETS 时）
    return new Response(
      '<!DOCTYPE html><html><head><title>Keen Worker Dev</title></head><body><h1>Keen Analytics Worker</h1><p>Running in dev mode without env.ASSETS.</p><p>Add <code>assets</code> to wrangler config for HTMLRewriter mode.</p></body></html>',
      { headers: { 'Content-Type': 'text/html' } }
    );
  },
};
