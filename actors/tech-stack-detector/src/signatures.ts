// Hand-written technology signatures. Written from each vendor's public embed docs and observed
// asset hostnames; not derived from Wappalyzer or any other fingerprint database.
//
// Precision first: a pattern should only match when the technology is really in use. Prefer
// vendor-owned asset hostnames, vendor-specific headers and cookie names, and generator tags over
// generic words. If a pattern could plausibly match on an unrelated page, leave it out.

export const CATEGORIES = [
    'cms',
    'ecommerce',
    'site-builder',
    'static-site-generator',
    'js-framework',
    'js-library',
    'ui-framework',
    'analytics',
    'tag-manager',
    'advertising',
    'marketing',
    'payments',
    'chat-support',
    'reviews',
    'personalization',
    'ab-testing',
    'consent',
    'fonts',
    'cdn',
    'hosting',
    'web-server',
    'backend',
    'monitoring',
    'security',
    'search',
    'video',
    'accessibility',
    'maps',
    'forms-scheduling',
    'translation',
] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Signature {
    name: string;
    category: Category;
    /** Response header name (lowercase) -> pattern on its value. Capture group 1, if any, is the version. */
    headers?: Record<string, RegExp>;
    /** Cookie name patterns. Only cookie names are ever read, never values. */
    cookies?: RegExp[];
    /** <meta name|property> (lowercase) -> pattern on content. `generator` is the usual one. */
    meta?: Record<string, RegExp>;
    /** Asset URL patterns, tested on script src, link href, iframe src, and inline <script> code. */
    assets?: RegExp[];
    /** Markers searched in the raw HTML. Weaker evidence than the above. */
    html?: RegExp[];
    /** Technologies this one implies (e.g. Next.js -> React). */
    implies?: string[];
}

const present = /^/;

export const SIGNATURES: Signature[] = [
    // ---------- CMS ----------
    { name: 'WordPress', category: 'cms', meta: { generator: /^WordPress(?: ([\d.]+))?/i }, assets: [/\/wp-(?:content|includes)\//], html: [/<link[^>]+rel=["']https:\/\/api\.w\.org\/["']/i], implies: ['PHP'] },
    { name: 'Drupal', category: 'cms', meta: { generator: /^Drupal(?: (\d+))?/i }, headers: { 'x-drupal-cache': present, 'x-drupal-dynamic-cache': present, 'x-generator': /^Drupal(?: (\d+))?/i }, html: [/data-drupal-selector=/, /drupal-settings-json/], implies: ['PHP'] },
    { name: 'Joomla', category: 'cms', meta: { generator: /^Joomla!?(?: ([\d.]+))?/i }, implies: ['PHP'] },
    { name: 'Ghost', category: 'cms', meta: { generator: /^Ghost(?: ([\d.]+))?/i }, headers: { 'x-ghost-cache-status': present } },
    { name: 'TYPO3', category: 'cms', meta: { generator: /^TYPO3(?: CMS)?(?: ([\d.]+))?/i }, assets: [/\/typo3(?:conf|temp)\//], implies: ['PHP'] },
    { name: 'Craft CMS', category: 'cms', headers: { 'x-powered-by': /\bCraft CMS\b/i }, cookies: [/^CraftSessionId$/] },
    { name: 'Adobe Experience Manager', category: 'cms', assets: [/\/etc\.clientlibs\//] },
    { name: 'Sitecore', category: 'cms', cookies: [/^SC_ANALYTICS_GLOBAL_COOKIE$/, /^sxa_site$/] },
    { name: 'HubSpot CMS', category: 'cms', meta: { generator: /^HubSpot$/i }, headers: { 'x-hs-cache-config': present, 'x-hs-content-id': present } },
    { name: 'Contentful', category: 'cms', assets: [/\/\/(?:images|assets|videos|downloads)\.ctfassets\.net\//], html: [/\/\/images\.ctfassets\.net\//] },
    { name: 'Sanity', category: 'cms', assets: [/\/\/cdn\.sanity\.io\//], html: [/\/\/cdn\.sanity\.io\/images\//] },
    { name: 'Storyblok', category: 'cms', assets: [/\/\/a(?:-us)?\.storyblok\.com\//], html: [/\/\/a(?:-us)?\.storyblok\.com\/f\//] },
    { name: 'Prismic', category: 'cms', assets: [/\/\/images\.prismic\.io\//, /\.cdn\.prismic\.io\//], html: [/\/\/images\.prismic\.io\//] },
    { name: 'Blogger', category: 'cms', meta: { generator: /^Blogger$/i } },
    { name: 'Concrete CMS', category: 'cms', meta: { generator: /^concrete5|^Concrete CMS/i }, implies: ['PHP'] },
    { name: 'Umbraco', category: 'cms', headers: { 'x-umbraco-version': /([\d.]+)?/ }, assets: [/\/umbraco\//i] },
    { name: 'DNN (DotNetNuke)', category: 'cms', cookies: [/^dnn_IsMobile$/, /^\.DOTNETNUKE$/], html: [/<!-- DNN Platform/] },

    // ---------- Site builders ----------
    { name: 'Webflow', category: 'site-builder', meta: { generator: /^Webflow$/i }, html: [/\sdata-wf-(?:page|site)=["']/], assets: [/\/\/(?:assets|uploads-ssl|cdn\.prod)\.website-files\.com\//, /\/\/assets-global\.website-files\.com\//] },
    { name: 'Wix', category: 'site-builder', meta: { generator: /^Wix\.com Website Builder/i }, headers: { 'x-wix-request-id': present }, assets: [/\/\/static\.parastorage\.com\//, /\/\/static\.wixstatic\.com\//] },
    { name: 'Squarespace', category: 'site-builder', headers: { server: /^Squarespace/i }, assets: [/\/\/(?:static1|assets|images)\.squarespace(?:-cdn)?\.com\//], html: [/Static\.SQUARESPACE_CONTEXT/] },
    { name: 'Framer', category: 'site-builder', meta: { generator: /^Framer(?: ([\w.]+))?/i }, assets: [/\/\/framerusercontent\.com\//, /\/\/events\.framer\.com\//] },
    { name: 'Weebly', category: 'site-builder', assets: [/\/\/cdn\d*\.editmysite\.com\//] },
    { name: 'GoDaddy Website Builder', category: 'site-builder', meta: { generator: /^Starfield Technologies; Go Daddy Website Builder|^GoDaddy Website Builder/i }, assets: [/\/\/img1\.wsimg\.com\/(?:blobby|isteam)\//] },
    { name: 'Duda', category: 'site-builder', assets: [/\/\/irp(?:-cdn)?\.(?:multiscreensite|cdn-website)\.com\//, /\/\/static\.cdn-website\.com\//] },
    { name: 'Carrd', category: 'site-builder', meta: { generator: /^Carrd/i } },
    { name: 'Hostinger Website Builder', category: 'site-builder', meta: { generator: /^Hostinger Website Builder/i } },
    { name: 'Unbounce', category: 'site-builder', assets: [/\/\/[a-z0-9.-]*\.ubembed\.com\//, /\/\/builder-assets\.unbounce\.com\//] },
    { name: 'Leadpages', category: 'site-builder', assets: [/\/\/static\.leadpages\.net\//] },
    { name: 'ClickFunnels', category: 'site-builder', assets: [/\/\/[a-z0-9.-]*\.clickfunnels\.com\/(?:assets|funnels|packs)\//] },
    { name: 'Elementor', category: 'site-builder', meta: { generator: /^Elementor(?: ([\d.]+))?/i }, assets: [/\/wp-content\/plugins\/elementor\//], implies: ['WordPress'] },
    { name: 'Divi', category: 'site-builder', assets: [/\/wp-content\/themes\/Divi\//] , implies: ['WordPress'] },

    // ---------- Static site generators ----------
    { name: 'Hugo', category: 'static-site-generator', meta: { generator: /^Hugo(?: ([\d.]+))?/i } },
    { name: 'Jekyll', category: 'static-site-generator', meta: { generator: /^Jekyll(?: v?([\d.]+))?/i } },
    { name: 'Hexo', category: 'static-site-generator', meta: { generator: /^Hexo(?: ([\d.]+))?/i } },
    { name: 'Docusaurus', category: 'static-site-generator', meta: { generator: /^Docusaurus(?: v?([\d.]+))?/i }, implies: ['React'] },
    { name: 'MkDocs', category: 'static-site-generator', meta: { generator: /^mkdocs-([\d.]+)/i } },
    { name: 'Eleventy', category: 'static-site-generator', meta: { generator: /^Eleventy(?: v?([\d.]+))?/i } },
    { name: 'VitePress', category: 'static-site-generator', meta: { generator: /^VitePress(?: v?([\d.]+))?/i }, implies: ['Vue.js'] },

    // ---------- E-commerce ----------
    { name: 'Shopify', category: 'ecommerce', headers: { 'x-shopid': present, 'x-shopify-stage': present, 'powered-by': /^Shopify/i }, cookies: [/^_shopify_[ys]$/, /^_shopify_essential$/], assets: [/\/\/cdn\.shopify\.com\//], html: [/\bShopify\.theme\s*=/] },
    { name: 'WooCommerce', category: 'ecommerce', meta: { generator: /^WooCommerce(?: ([\d.]+))?/i }, assets: [/\/wp-content\/plugins\/woocommerce\//], cookies: [/^woocommerce_(?:items_in_cart|cart_hash)$/, /^wp_woocommerce_session_/], implies: ['WordPress'] },
    { name: 'BigCommerce', category: 'ecommerce', assets: [/\/\/cdn\d*\.bigcommerce\.com\//], headers: { 'x-bc-storefront-request-id': present }, html: [/\bvar BCData\s*=/] },
    { name: 'Magento', category: 'ecommerce', cookies: [/^X-Magento-Vary$/, /^mage-cache-(?:storage|sessid)$/], html: [/type=["']text\/x-magento-init["']/, /\/static\/version\d+\/frontend\//], implies: ['PHP'] },
    { name: 'PrestaShop', category: 'ecommerce', meta: { generator: /^PrestaShop/i }, cookies: [/^PrestaShop-[0-9a-f]{32}$/], html: [/\bvar prestashop\s*=/], implies: ['PHP'] },
    { name: 'Salesforce Commerce Cloud', category: 'ecommerce', cookies: [/^dwsid$/, /^dwac_/], assets: [/\/on\/demandware\.static\//] },
    { name: 'Shopware', category: 'ecommerce', meta: { generator: /^Shopware/i }, cookies: [/^sw-states$/, /^session-$/], implies: ['PHP'] },
    { name: 'OpenCart', category: 'ecommerce', cookies: [/^OCSESSID$/], html: [/index\.php\?route=(?:common|product)\//], implies: ['PHP'] },
    { name: 'Ecwid', category: 'ecommerce', assets: [/\/\/app\.ecwid\.com\/script\.js/] },
    { name: 'Lightspeed eCom', category: 'ecommerce', assets: [/\/\/assets\.webshopapp\.com\//] },
    { name: 'Snipcart', category: 'ecommerce', assets: [/\/\/cdn\.snipcart\.com\//] },
    { name: 'Gumroad', category: 'ecommerce', assets: [/\/\/gumroad\.com\/js\/gumroad(?:-embed)?\.js/] },
    { name: 'Squarespace Commerce', category: 'ecommerce', html: [/\/\/static1\.squarespace\.com\/static\/[^"']*\/commerce/] , implies: ['Squarespace'] },
    { name: 'ReCharge', category: 'ecommerce', assets: [/\/\/(?:static\.)?rechargecdn\.com\//, /\/\/[a-z0-9.-]*\.rechargeapps\.com\//] },

    // ---------- JS frameworks ----------
    { name: 'Next.js', category: 'js-framework', headers: { 'x-powered-by': /^Next\.js(?: ([\d.]+))?/i, 'x-nextjs-cache': present, 'x-nextjs-prerender': present, 'x-nextjs-stale-time': present }, assets: [/\/_next\/static\//], html: [/<script id=["']__NEXT_DATA__["']/], implies: ['React'] },
    { name: 'Nuxt', category: 'js-framework', assets: [/\/_nuxt\//], html: [/window\.__NUXT__\s*=/, /<div id=["']__nuxt["']/], implies: ['Vue.js'] },
    { name: 'Gatsby', category: 'js-framework', meta: { generator: /^Gatsby(?: ([\d.]+))?/i }, html: [/<div id=["']___gatsby["']/], implies: ['React'] },
    { name: 'Remix', category: 'js-framework', html: [/window\.__remixContext\s*=/], implies: ['React'] },
    { name: 'SvelteKit', category: 'js-framework', html: [/\sdata-sveltekit-[a-z]+=/, /__sveltekit_[a-z0-9]+\s*=/], implies: ['Svelte'] },
    { name: 'Astro', category: 'js-framework', meta: { generator: /^Astro(?: v?([\d.]+))?/i }, html: [/<astro-island\b/] },
    { name: 'Angular', category: 'js-framework', html: [/\sng-version=["']([\d.]+)["']/] },
    { name: 'AngularJS', category: 'js-framework', assets: [/\/angular(?:js)?\/([\d.]+)\/angular(?:\.min)?\.js/, /\/angular(?:\.min)?\.js(?:[?#]|$)/] },
    { name: 'Ember.js', category: 'js-framework', html: [/class=["'][^"']*\bember-application\b/] },
    { name: 'React', category: 'js-library', assets: [/\/react(?:-dom)?(?:@([\d.]+))?\/umd\//, /\/react-dom(?:\.production)?(?:\.min)?\.js/], html: [/\sdata-reactroot[\s=>]/] },
    { name: 'Vue.js', category: 'js-library', assets: [/\/vue(?:@([\d.]+))?\/dist\/vue/, /\/vue(?:\.global)?(?:\.prod)?(?:\.min)?\.js(?:[?#]|$)/], html: [/\sdata-v-app[\s=>]/, /\sdata-v-[0-9a-f]{8}[\s=>]/] },
    { name: 'Svelte', category: 'js-library' },
    { name: 'Preact', category: 'js-library', assets: [/\/preact(?:@([\d.]+))?\/dist\//] },
    { name: 'jQuery', category: 'js-library', assets: [/\/jquery(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.slim)?(?:\.min)?\.js(?:[?#]|$)/, /\/jquery\/(\d+\.\d+(?:\.\d+)?)\/jquery(?:\.slim)?(?:\.min)?\.js/, /\/jquery-(\d+\.\d+\.\d+)(?:\.min)?\.[0-9a-f]{6,}\.js/] },
    { name: 'jQuery UI', category: 'js-library', assets: [/\/jquery-ui(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js(?:[?#]|$)/, /\/jqueryui\/([\d.]+)\//] },
    { name: 'Alpine.js', category: 'js-library', assets: [/\/alpinejs(?:@([\d.]+))?\//, /\/alpine(?:\.min)?\.js(?:[?#]|$)/] },
    { name: 'htmx', category: 'js-library', assets: [/\/htmx\.org(?:@([\d.]+))?\//, /\/htmx(?:\.min)?\.js(?:[?#]|$)/] },
    { name: 'GSAP', category: 'js-library', assets: [/\/gsap(?:@([\d.]+))?\//, /\/gsap\/([\d.]+)\//, /\/gsap(?:\.min)?\.js(?:[?#]|$)/] },
    { name: 'Swiper', category: 'js-library', assets: [/\/swiper(?:-bundle)?(?:\.min)?\.(?:js|css)(?:[?#]|$)/, /\/swiper@([\d.]+)\//] },
    { name: 'Lodash', category: 'js-library', assets: [/\/lodash(?:@([\d.]+))?\/lodash(?:\.min)?\.js/, /\/lodash\.js\/([\d.]+)\//] },
    { name: 'Lottie', category: 'js-library', assets: [/\/lottie(?:-web|-player)?(?:@[\d.]+)?\/.*lottie[^/]*\.js/, /\/\/unpkg\.com\/@lottiefiles\//] },

    // ---------- UI frameworks ----------
    { name: 'Bootstrap', category: 'ui-framework', assets: [/\/bootstrap(?:\.bundle)?(?:\.min)?\.(?:js|css)(?:[?#]|$)/, /\/bootstrap@([\d.]+)\//, /\/twitter-bootstrap\/([\d.]+)\//] },
    { name: 'Tailwind CSS', category: 'ui-framework', assets: [/\/\/cdn\.tailwindcss\.com/, /\/tailwindcss@([\d.]+)\//] },
    { name: 'Bulma', category: 'ui-framework', assets: [/\/bulma(?:@([\d.]+))?\/css\/bulma/, /\/bulma(?:\.min)?\.css(?:[?#]|$)/] },
    { name: 'Foundation', category: 'ui-framework', assets: [/\/foundation-sites(?:@([\d.]+))?\//, /\/foundation(?:\.min)?\.(?:js|css)(?:[?#]|$)/] },
    { name: 'Font Awesome', category: 'ui-framework', assets: [/\/\/kit\.fontawesome\.com\//, /\/\/use\.fontawesome\.com\//, /\/font-?awesome(?:\.min)?\.css/i, /\/font-awesome\/([\d.]+)\//, /\/fontawesome-free(?:@([\d.]+))?\//] },

    // ---------- Fonts ----------
    { name: 'Google Fonts', category: 'fonts', assets: [/\/\/fonts\.googleapis\.com\//, /\/\/fonts\.gstatic\.com\//] },
    { name: 'Adobe Fonts', category: 'fonts', assets: [/\/\/use\.typekit\.net\//, /\/\/p\.typekit\.net\//] },
    { name: 'Bunny Fonts', category: 'fonts', assets: [/\/\/fonts\.bunny\.net\//] },
    { name: 'Fonts.com', category: 'fonts', assets: [/\/\/fast\.fonts\.net\//] },
    { name: 'Cloud.typography', category: 'fonts', assets: [/\/\/cloud\.typography\.com\//] },

    // ---------- Analytics ----------
    { name: 'Google Analytics 4', category: 'analytics', assets: [/googletagmanager\.com\/gtag\/js\?id=G-/], html: [/gtag\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]{6,}['"]/] },
    { name: 'Universal Analytics', category: 'analytics', assets: [/\/\/(?:www|ssl)\.google-analytics\.com\/(?:analytics|ga)\.js/, /googletagmanager\.com\/gtag\/js\?id=UA-/] },
    { name: 'Segment', category: 'analytics', assets: [/\/\/cdn\.segment\.(?:com|io)\/analytics\.js/] },
    { name: 'Hotjar', category: 'analytics', assets: [/\/\/static\.hotjar\.com\//, /\/\/script\.hotjar\.com\//] },
    { name: 'Mixpanel', category: 'analytics', assets: [/\/\/cdn(?:4)?\.mxpnl\.com\//, /mixpanel-2-latest(?:\.min)?\.js/, /\/\/cdn\.mixpanel\.com\//] },
    { name: 'Amplitude', category: 'analytics', assets: [/\/\/cdn\.amplitude\.com\//] },
    { name: 'Heap', category: 'analytics', assets: [/\/\/cdn\.heapanalytics\.com\//] },
    { name: 'Plausible', category: 'analytics', assets: [/\/\/plausible\.io\/js\//] },
    { name: 'Fathom', category: 'analytics', assets: [/\/\/cdn\.usefathom\.com\//] },
    { name: 'Matomo', category: 'analytics', assets: [/\/matomo\.js(?:[?#]|$)/, /\/piwik\.js(?:[?#]|$)/, /\/\/cdn\.matomo\.cloud\//], html: [/_paq\.push\(\s*\[\s*['"]setSiteId['"]/] },
    { name: 'Piwik PRO', category: 'analytics', assets: [/\/\/[a-z0-9.-]+\.containers\.piwik\.pro\//, /\.piwik\.pro\/ppms\.js/] },
    { name: 'Microsoft Clarity', category: 'analytics', assets: [/\/\/www\.clarity\.ms\/tag\//] },
    { name: 'FullStory', category: 'analytics', assets: [/\/\/(?:edge\.)?fullstory\.com\/s\/fs\.js/], html: [/window\['_fs_host'\]|window\["_fs_host"\]/] },
    { name: 'Adobe Analytics', category: 'analytics', assets: [/\/AppMeasurement(?:\.min)?\.js/, /\/s_code\.js(?:[?#]|$)/] },
    { name: 'PostHog', category: 'analytics', assets: [/\/\/(?:[a-z]+-)?(?:assets\.)?i\.posthog\.com\//, /\/\/app\.posthog\.com\/static\//, /posthog\.init\(/] },
    { name: 'Yandex Metrica', category: 'analytics', assets: [/\/\/mc\.yandex\.(?:ru|com)\/(?:metrika|watch)\//] },
    { name: 'Cloudflare Web Analytics', category: 'analytics', assets: [/\/\/static\.cloudflareinsights\.com\/beacon(?:\.min)?\.js/] },
    { name: 'Vercel Analytics', category: 'analytics', assets: [/\/_vercel\/insights\/script\.js/, /\/\/va\.vercel-scripts\.com\//] },
    { name: 'Vercel Speed Insights', category: 'monitoring', assets: [/\/_vercel\/speed-insights\/script\.js/] },
    { name: 'Crazy Egg', category: 'analytics', assets: [/\/\/script\.crazyegg\.com\//] },
    { name: 'Lucky Orange', category: 'analytics', assets: [/\/\/tools\.luckyorange\.com\//, /\/\/[a-z0-9.-]*\.luckyorange\.(?:com|net)\/[^"']*\.js/] },
    { name: 'Mouseflow', category: 'analytics', assets: [/\/\/cdn\.mouseflow\.com\//] },
    { name: 'Pendo', category: 'analytics', assets: [/\/\/cdn\.pendo\.io\//] },
    { name: 'Statcounter', category: 'analytics', assets: [/\/\/(?:www|secure)\.statcounter\.com\/counter\//] },
    { name: 'Simple Analytics', category: 'analytics', assets: [/\/\/scripts\.simpleanalyticscdn\.com\//] },
    { name: 'Umami', category: 'analytics', assets: [/\/\/cloud\.umami\.is\/script\.js/, /\/umami\.js(?:[?#]|$)/] },
    { name: 'Contentsquare', category: 'analytics', assets: [/\/\/t\.contentsquare\.net\//] },
    { name: 'Quantcast Measure', category: 'analytics', assets: [/\/\/secure\.quantserve\.com\/quant\.js/] },
    { name: 'Chartbeat', category: 'analytics', assets: [/\/\/static\.chartbeat\.com\//] },
    { name: 'Smartlook', category: 'analytics', assets: [/\/\/web-sdk\.smartlook\.com\//, /\/\/rec\.smartlook\.com\//] },
    { name: 'Qualtrics Site Intercept', category: 'analytics', assets: [/\.siteintercept\.qualtrics\.com\//] },

    // ---------- Tag managers ----------
    { name: 'Google Tag Manager', category: 'tag-manager', assets: [/googletagmanager\.com\/gtm\.js/, /googletagmanager\.com\/ns\.html\?id=GTM-/] },
    { name: 'Adobe Experience Platform Tags', category: 'tag-manager', assets: [/\/\/assets\.adobedtm\.com\//] },
    { name: 'Tealium', category: 'tag-manager', assets: [/\/\/tags\.tiqcdn\.com\//] },
    { name: 'Ensighten', category: 'tag-manager', assets: [/\/\/nexus\.ensighten\.com\//] },

    // ---------- Advertising ----------
    { name: 'Meta Pixel', category: 'advertising', assets: [/\/\/connect\.facebook\.net\/[a-zA-Z_]+\/fbevents\.js/, /\/\/connect\.facebook\.net\/signals\/config\//], html: [/fbq\(\s*['"]init['"]/] },
    { name: 'TikTok Pixel', category: 'advertising', assets: [/\/\/analytics\.tiktok\.com\/i18n\/pixel\//] },
    { name: 'LinkedIn Insight Tag', category: 'advertising', assets: [/\/\/snap\.licdn\.com\/li\.lms-analytics\//], html: [/_linkedin_partner_id\s*=/] },
    { name: 'Pinterest Tag', category: 'advertising', assets: [/\/\/s\.pinimg\.com\/ct\/core\.js/] },
    { name: 'Snap Pixel', category: 'advertising', assets: [/\/\/sc-static\.net\/scevent\.min\.js/] },
    { name: 'X (Twitter) Pixel', category: 'advertising', assets: [/\/\/static\.ads-twitter\.com\/(?:uwt|oct)\.js/] },
    { name: 'Reddit Pixel', category: 'advertising', assets: [/\/\/www\.redditstatic\.com\/ads\/pixel\.js/] },
    { name: 'Microsoft Advertising UET', category: 'advertising', assets: [/\/\/bat\.bing\.com\/bat\.js/] },
    { name: 'Google Ads', category: 'advertising', assets: [/googletagmanager\.com\/gtag\/js\?id=AW-/, /\/\/www\.googleadservices\.com\/pagead\/conversion(?:_async)?\.js/], html: [/gtag\(\s*['"]config['"]\s*,\s*['"]AW-\d+['"]/] },
    { name: 'Google AdSense', category: 'advertising', assets: [/\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js/] },
    { name: 'Google Publisher Tag', category: 'advertising', assets: [/\/\/securepubads\.g\.doubleclick\.net\/tag\/js\/gpt\.js/, /\/\/www\.googletagservices\.com\/tag\/js\/gpt\.js/] },
    { name: 'Criteo', category: 'advertising', assets: [/\/\/static\.criteo\.net\/js\//, /\/\/dynamic\.criteo\.com\//] },
    { name: 'Taboola', category: 'advertising', assets: [/\/\/cdn\.taboola\.com\//] },
    { name: 'Outbrain', category: 'advertising', assets: [/\/\/widgets\.outbrain\.com\//, /\/\/amplify\.outbrain\.com\/cp\/obtp\.js/] },
    { name: 'Quora Pixel', category: 'advertising', assets: [/\/\/a\.quora\.com\/qevents\.js/] },
    { name: 'AdRoll', category: 'advertising', assets: [/\/\/s\.adroll\.com\//] },
    { name: 'Impact', category: 'advertising', assets: [/\/\/utt\.impactcdn\.com\//] },
    { name: 'Prebid.js', category: 'advertising', html: [/\bpbjs\s*=\s*pbjs\s*\|\|/] },

    // ---------- Marketing: email, SMS, automation, popups ----------
    { name: 'HubSpot', category: 'marketing', assets: [/\/\/js(?:-[a-z0-9]+)?\.hs-scripts\.com\//, /\/\/js\.hs-analytics\.net\//, /\/\/js(?:-[a-z0-9]+)?\.hsforms\.net\//, /\/\/js\.hsleadflows\.net\//], cookies: [/^hubspotutk$/, /^__hs(?:tc|sc)$/] },
    { name: 'Klaviyo', category: 'marketing', assets: [/\/\/static(?:-tracking)?\.klaviyo\.com\//, /\/\/a\.klaviyo\.com\/media\/js\//] },
    { name: 'Mailchimp', category: 'marketing', assets: [/\/\/chimpstatic\.com\/mcjs-connected\//, /\/\/[a-z0-9.-]+\.list-manage\.com\//, /\/\/downloads\.mailchimp\.com\/js\//] },
    { name: 'Marketo', category: 'marketing', assets: [/\/\/munchkin\.marketo\.net\//, /\/\/[a-z0-9.-]+\.marketo\.com\/js\/forms2\//] },
    { name: 'Salesforce Account Engagement (Pardot)', category: 'marketing', assets: [/\/\/pi\.pardot\.com\/pd\.js/], html: [/\bpiAId\s*=\s*['"]\d+['"]/] },
    { name: 'Omnisend', category: 'marketing', assets: [/\/\/omnisnippet1\.com\//, /\/\/omnisrc\.com\//] },
    { name: 'Attentive', category: 'marketing', assets: [/\/\/cdn\.attn\.tv\//] },
    { name: 'Postscript', category: 'marketing', assets: [/\/\/sdk\.postscript\.io\//] },
    { name: 'Privy', category: 'marketing', assets: [/\/\/widget\.privy\.com\//] },
    { name: 'OptinMonster', category: 'marketing', assets: [/\/\/a\.omappapi\.com\//] },
    { name: 'Brevo', category: 'marketing', assets: [/\/\/sibautomation\.com\/sa\.js/, /\/\/conversations-widget\.brevo\.com\//, /\/\/sibforms\.com\//, /\/\/cdn\.brevo\.com\//] },
    { name: 'Kit (ConvertKit)', category: 'marketing', assets: [/\/\/f\.convertkit\.com\//, /\/\/[a-z0-9-]+\.kit\.com\/[a-z0-9]+\/index\.js/] },
    { name: 'Customer.io', category: 'marketing', assets: [/\/\/assets\.customer\.io\//] },
    { name: 'Drip', category: 'marketing', assets: [/\/\/tag\.getdrip\.com\//] },
    { name: 'Braze', category: 'marketing', assets: [/\/\/js\.appboycdn\.com\//, /\/\/cdn\.braze\.com\/web-sdk\//] },
    { name: 'OneSignal', category: 'marketing', assets: [/\/\/cdn\.onesignal\.com\/sdks\//] },
    { name: 'ActiveCampaign', category: 'marketing', assets: [/\/\/diffuser-cdn\.app-us1\.com\//, /\/\/trackcmp\.net\//] },
    { name: 'Justuno', category: 'marketing', assets: [/\/\/cdn\.justuno\.com\//] },
    { name: 'Sumo', category: 'marketing', assets: [/\/\/load\.sumo(?:me)?\.com\//] },
    { name: 'Smile.io', category: 'marketing', assets: [/\/\/js\.smile\.io\//, /\/\/cdn\.sweettooth\.io\//] },
    { name: 'LoyaltyLion', category: 'marketing', assets: [/\/\/sdk\.loyaltylion\.net\//] },
    { name: 'ShareThis', category: 'marketing', assets: [/\/\/platform-api\.sharethis\.com\//] },

    // ---------- Payments ----------
    { name: 'Stripe', category: 'payments', assets: [/\/\/js\.stripe\.com\//], cookies: [/^__stripe_(?:mid|sid)$/] },
    { name: 'PayPal', category: 'payments', assets: [/\/\/www\.paypal\.com\/sdk\/js/, /\/\/www\.paypalobjects\.com\//, /\/\/www\.paypal\.com\/(?:tagmanager|[a-z_]+\/sdk)\//] },
    { name: 'Klarna', category: 'payments', assets: [/\/\/js\.klarna\.com\//, /\/\/[a-z0-9.-]*\.klarnaservices\.com\//, /\/\/x\.klarnacdn\.net\//] },
    { name: 'Afterpay', category: 'payments', assets: [/\/\/js\.afterpay\.com\//, /\/\/static\.afterpay\.com\//, /\/\/portal\.afterpay\.com\//, /\/\/js\.squarecdn\.com\/square-marketplace-js\//] },
    { name: 'Clearpay', category: 'payments', assets: [/\/\/static\.clearpay\.co\.uk\//, /\/\/js\.clearpay\.co\.uk\//] },
    { name: 'Affirm', category: 'payments', assets: [/\/\/cdn1(?:-sandbox)?\.affirm\.com\/js\/v2\/affirm\.js/] },
    { name: 'Sezzle', category: 'payments', assets: [/\/\/widget\.sezzle\.com\//] },
    { name: 'Braintree', category: 'payments', assets: [/\/\/js\.braintreegateway\.com\//] },
    { name: 'Adyen', category: 'payments', assets: [/\/\/checkoutshopper-(?:live|test)(?:-[a-z]+)?\.adyen\.com\//, /\/\/checkoutshopper-live\.cdn\.adyen\.com\//] },
    { name: 'Square', category: 'payments', assets: [/\/\/(?:sandbox\.)?web\.squarecdn\.com\//, /\/\/js\.squareup\.com\//] },
    { name: 'Google Pay', category: 'payments', assets: [/\/\/pay\.google\.com\/gp\/p\/js\/pay\.js/] },
    { name: 'Amazon Pay', category: 'payments', assets: [/\/\/static-[a-z]{2}\.payments-amazon\.com\//] },
    { name: 'Shop Pay', category: 'payments', html: [/<shop-pay-(?:button|wallet-button|installments-banner)\b/] },
    { name: 'Paddle', category: 'payments', assets: [/\/\/cdn\.paddle\.com\/paddle\//] },
    { name: 'Chargebee', category: 'payments', assets: [/\/\/js\.chargebee\.com\//] },
    { name: 'Recurly', category: 'payments', assets: [/\/\/js\.recurly\.com\//] },
    { name: 'Authorize.net', category: 'payments', assets: [/\/\/js\.authorize\.net\//, /\/\/jstest\.authorize\.net\//] },
    { name: 'Mollie', category: 'payments', assets: [/\/\/js\.mollie\.com\//] },
    { name: 'Razorpay', category: 'payments', assets: [/\/\/checkout\.razorpay\.com\//] },
    { name: 'Lemon Squeezy', category: 'payments', assets: [/\/\/assets\.lemonsqueezy\.com\/lemon\.js/, /\/\/app\.lemonsqueezy\.com\/js\//] },

    // ---------- Chat and support ----------
    { name: 'Intercom', category: 'chat-support', assets: [/\/\/widget\.intercom\.io\//, /\/\/js\.intercomcdn\.com\//], html: [/window\.intercomSettings\s*=/] },
    { name: 'Drift', category: 'chat-support', assets: [/\/\/js\.driftt\.com\//] },
    { name: 'Zendesk', category: 'chat-support', assets: [/\/\/static\.zdassets\.com\//, /\/\/ekr\.zdassets\.com\//, /\/\/v2\.zopim\.com\//] },
    { name: 'Crisp', category: 'chat-support', assets: [/\/\/client\.crisp\.chat\//] },
    { name: 'Tawk.to', category: 'chat-support', assets: [/\/\/embed\.tawk\.to\//] },
    { name: 'LiveChat', category: 'chat-support', assets: [/\/\/cdn\.livechatinc\.com\//] },
    { name: 'Tidio', category: 'chat-support', assets: [/\/\/code\.tidio\.co\//] },
    { name: 'Freshworks (Freshchat/Freshdesk)', category: 'chat-support', assets: [/\/\/wchat\.freshchat\.com\//, /\/\/widget\.freshworks\.com\//, /\/\/[a-z0-9.-]+\.freshchat\.com\/js\//] },
    { name: 'Olark', category: 'chat-support', assets: [/\/\/static\.olark\.com\//] },
    { name: 'Gorgias', category: 'chat-support', assets: [/\/\/config\.gorgias\.chat\//, /\/\/assets\.gorgias\.chat\//] },
    { name: 'Help Scout Beacon', category: 'chat-support', assets: [/\/\/beacon-v2\.helpscout\.net/] },
    { name: 'Re:amaze', category: 'chat-support', assets: [/\/\/cdn\.reamaze\.com\//] },
    { name: 'Qualified', category: 'chat-support', assets: [/\/\/js\.qualified\.com\//] },
    { name: 'HubSpot Chat', category: 'chat-support', assets: [/\/\/js\.usemessages\.com\//] },
    { name: 'Gladly', category: 'chat-support', assets: [/\/\/cdn\.gladly\.com\/chat-sdk\//] },
    { name: 'Kustomer', category: 'chat-support', assets: [/\/\/cdn\.kustomerapp\.com\//] },

    // ---------- Reviews ----------
    { name: 'Yotpo', category: 'reviews', assets: [/\/\/staticw2\.yotpo\.com\//, /\/\/cdn-widgetsrepository\.yotpo\.com\//] },
    { name: 'Judge.me', category: 'reviews', assets: [/\/\/(?:cdn\d*|cdnwidget)\.judge\.me\//] },
    { name: 'Trustpilot', category: 'reviews', assets: [/\/\/widget\.trustpilot\.com\/bootstrap\//] },
    { name: 'Okendo', category: 'reviews', assets: [/\/\/[a-z0-9.-]*\.okendo\.io\//] },
    { name: 'Stamped.io', category: 'reviews', assets: [/\/\/cdn\d*\.stamped\.io\//] },
    { name: 'Bazaarvoice', category: 'reviews', assets: [/\/\/apps\.bazaarvoice\.com\//, /\/\/display\.ugc\.bazaarvoice\.com\//] },
    { name: 'REVIEWS.io', category: 'reviews', assets: [/\/\/widget\.reviews\.io\//] },
    { name: 'Feefo', category: 'reviews', assets: [/\/\/api\.feefo\.com\/api\/javascript\//] },
    { name: 'PowerReviews', category: 'reviews', assets: [/\/\/ui\.powerreviews\.com\//] },

    // ---------- Personalization / search ----------
    { name: 'Nosto', category: 'personalization', assets: [/\/\/connect\.nosto\.com\//] },
    { name: 'Rebuy', category: 'personalization', assets: [/\/\/(?:cdn\.)?rebuyengine\.com\//] },
    { name: 'Dynamic Yield', category: 'personalization', assets: [/\/\/cdn(?:-eu)?\.dynamicyield\.com\//] },
    { name: 'Algolia', category: 'search', assets: [/\/algoliasearch(?:@([\d.]+))?\//, /\/\/[a-z0-9-]+-dsn\.algolia\.net\//, /\/instantsearch\.js(?:@([\d.]+))?\//] },
    { name: 'Klevu', category: 'search', assets: [/\/\/js\.klevu\.com\//] },
    { name: 'Searchanise', category: 'search', assets: [/\/\/searchanise-[a-z0-9]+\.kxcdn\.com\//, /\/\/www\.searchanise\.com\/widgets\//] },
    { name: 'Searchspring', category: 'search', assets: [/\/\/snapui\.searchspring\.io\//] },
    { name: 'Coveo', category: 'search', assets: [/\/\/static\.cloud\.coveo\.com\//] },

    // ---------- A/B testing ----------
    { name: 'Optimizely', category: 'ab-testing', assets: [/\/\/cdn\.optimizely\.com\/js\//, /\/\/cdn-pci\.optimizely\.com\//] },
    { name: 'VWO', category: 'ab-testing', assets: [/\/\/dev\.visualwebsiteoptimizer\.com\//], html: [/window\._vwo_code\s*=/] },
    { name: 'AB Tasty', category: 'ab-testing', assets: [/\/\/try\.abtasty\.com\//] },
    { name: 'Convert', category: 'ab-testing', assets: [/\/\/cdn-\d+\.convertexperiments\.com\//] },
    { name: 'Kameleoon', category: 'ab-testing', assets: [/\/\/[a-z0-9]+\.kameleoon\.(?:eu|io)\//] },
    { name: 'LaunchDarkly', category: 'ab-testing', assets: [/\/\/unpkg\.com\/launchdarkly-js-client-sdk/, /\/\/app\.launchdarkly\.com\/sdk\//] },
    { name: 'Intellimize', category: 'ab-testing', assets: [/\/\/cdn\.intellimize\.co\//] },

    // ---------- Consent ----------
    { name: 'OneTrust', category: 'consent', assets: [/\/\/cdn\.cookielaw\.org\//, /\/\/optanon\.blob\.core\.windows\.net\//, /\/\/cookie-cdn\.cookiepro\.com\//], cookies: [/^OptanonConsent$/] },
    { name: 'Cookiebot', category: 'consent', assets: [/\/\/consent(?:cdn)?\.cookiebot\.(?:com|eu)\//] },
    { name: 'TrustArc', category: 'consent', assets: [/\/\/consent\.trustarc\.com\//] },
    { name: 'Usercentrics', category: 'consent', assets: [/\/\/app\.usercentrics\.eu\//, /\/\/web\.cmp\.usercentrics\.eu\//] },
    { name: 'Didomi', category: 'consent', assets: [/\/\/sdk\.privacy-center\.org\//] },
    { name: 'Osano', category: 'consent', assets: [/\/\/cmp\.osano\.com\//] },
    { name: 'Termly', category: 'consent', assets: [/\/\/app\.termly\.io\/(?:embed|resource-blocker)/] },
    { name: 'CookieYes', category: 'consent', assets: [/\/\/cdn-cookieyes\.com\//] },
    { name: 'iubenda', category: 'consent', assets: [/\/\/cdn\.iubenda\.com\//, /\/\/cs\.iubenda\.com\//] },
    { name: 'Quantcast Choice', category: 'consent', assets: [/\/\/cmp\.quantcast\.com\//, /\/\/quantcast\.mgr\.consensu\.org\//] },
    { name: 'Complianz', category: 'consent', assets: [/\/wp-content\/plugins\/complianz-gdpr(?:-premium)?\//], implies: ['WordPress'] },
    { name: 'Ketch', category: 'consent', assets: [/\/\/global\.ketchcdn\.com\//] },
    { name: 'Sourcepoint', category: 'consent', assets: [/\/\/cdn\.privacy-mgmt\.com\//] },

    // ---------- Monitoring ----------
    { name: 'Sentry', category: 'monitoring', assets: [/\/\/(?:browser|js)\.sentry-cdn\.com\//], html: [/\bSentry\.init\(\s*\{/] },
    { name: 'Datadog RUM', category: 'monitoring', assets: [/\/\/www\.datadoghq-browser-agent\.com\//], html: [/\bDD_RUM\.init\(/] },
    { name: 'New Relic', category: 'monitoring', assets: [/\/\/js-agent\.newrelic\.com\//], html: [/\bNREUM\s*=\s*\|\|/, /window\.NREUM\s*\|\|/, /;NREUM\./] },
    { name: 'Dynatrace', category: 'monitoring', assets: [/\/ruxitagentjs_[A-Za-z0-9_]+\.js/], cookies: [/^dtCookie$/, /^rxVisitor$/] },
    { name: 'LogRocket', category: 'monitoring', assets: [/\/\/cdn\.(?:logrocket\.io|lr-ingest\.io|lr-in\.com|lr-in-prod\.com|lgrckt-in\.com)\//] },
    { name: 'Bugsnag', category: 'monitoring', assets: [/\/\/d2wy8f7a9ursnm\.cloudfront\.net\/v\d+\/bugsnag/, /\/bugsnag(?:\.min)?\.js(?:[?#]|$)/] },
    { name: 'Rollbar', category: 'monitoring', html: [/var _rollbarConfig\s*=/] },
    { name: 'Raygun', category: 'monitoring', assets: [/\/\/cdn\.raygun\.io\//] },
    { name: 'Elastic APM RUM', category: 'monitoring', assets: [/\/elastic-apm-rum(?:\.umd)?(?:\.min)?\.js/] },
    { name: 'SpeedCurve', category: 'monitoring', assets: [/\/\/cdn\.speedcurve\.com\//] },

    // ---------- Security / bot protection (presence only; we never try to get past these) ----------
    { name: 'reCAPTCHA', category: 'security', assets: [/\/\/www\.(?:google|recaptcha)\.(?:com|net)\/recaptcha\/(?:api|enterprise)\.js/] },
    { name: 'hCaptcha', category: 'security', assets: [/\/\/(?:js\.)?hcaptcha\.com\/1\/api\.js/] },
    { name: 'Cloudflare Turnstile', category: 'security', assets: [/\/\/challenges\.cloudflare\.com\/turnstile\//] },
    { name: 'Imperva', category: 'security', headers: { 'x-iinfo': present, 'x-cdn': /Imperva|Incapsula/i }, cookies: [/^incap_ses_/, /^visid_incap_/] },
    { name: 'Sucuri', category: 'security', headers: { 'x-sucuri-id': present, server: /^Sucuri\/Cloudproxy/i } },

    // ---------- CDN ----------
    { name: 'Cloudflare', category: 'cdn', headers: { 'cf-ray': present, server: /^cloudflare$/i, 'cf-cache-status': present } },
    { name: 'Fastly', category: 'cdn', headers: { 'x-fastly-request-id': present, 'fastly-restarts': present, 'x-served-by': /^cache-[a-z0-9]+-[A-Z]{3,4}\d*(?:,|$)/ } },
    { name: 'Akamai', category: 'cdn', headers: { server: /^Akamai(?:GHost|NetStorage)/i, 'x-akamai-transformed': present, 'akamai-grn': present, 'akamai-cache-status': present } },
    { name: 'Amazon CloudFront', category: 'cdn', headers: { 'x-amz-cf-id': present, 'x-amz-cf-pop': present, via: /\bCloudFront\b/i } },
    { name: 'Azure Front Door', category: 'cdn', headers: { 'x-azure-ref': present } },
    { name: 'Bunny CDN', category: 'cdn', headers: { server: /^BunnyCDN/i, 'cdn-pullzone': present } },
    { name: 'KeyCDN', category: 'cdn', headers: { server: /^keycdn-engine/i } },
    { name: 'StackPath', category: 'cdn', headers: { 'x-hw': present, server: /^StackPath/i } },
    { name: 'jsDelivr', category: 'cdn', assets: [/\/\/cdn\.jsdelivr\.net\//, /\/\/fastly\.jsdelivr\.net\//] },
    { name: 'cdnjs', category: 'cdn', assets: [/\/\/cdnjs\.cloudflare\.com\/ajax\/libs\//] },
    { name: 'unpkg', category: 'cdn', assets: [/\/\/unpkg\.com\//] },
    { name: 'Google Hosted Libraries', category: 'cdn', assets: [/\/\/ajax\.googleapis\.com\/ajax\/libs\//] },
    { name: 'Varnish', category: 'cdn', headers: { 'x-varnish': present, via: /\bvarnish\b/i } },

    // ---------- Hosting / PaaS ----------
    { name: 'Vercel', category: 'hosting', headers: { 'x-vercel-id': present, 'x-vercel-cache': present, server: /^Vercel$/i } },
    { name: 'Netlify', category: 'hosting', headers: { 'x-nf-request-id': present, server: /^Netlify$/i } },
    { name: 'GitHub Pages', category: 'hosting', headers: { server: /^GitHub\.com$/ } },
    { name: 'Fly.io', category: 'hosting', headers: { 'fly-request-id': present, server: /^Fly\// } },
    { name: 'Render', category: 'hosting', headers: { 'x-render-origin-server': present, 'rndr-id': present } },
    { name: 'Heroku', category: 'hosting', headers: { via: /\bvegur\b|\bheroku-router\b/i } },
    { name: 'Firebase Hosting', category: 'hosting', headers: { 'x-firebase-hosting-version': present } },
    { name: 'Amazon S3', category: 'hosting', headers: { server: /^AmazonS3$/i, 'x-amz-bucket-region': present } },
    { name: 'WP Engine', category: 'hosting', headers: { 'x-powered-by': /WP Engine/i, 'wpe-backend': present }, implies: ['WordPress'] },
    { name: 'Kinsta', category: 'hosting', headers: { 'x-kinsta-cache': present }, implies: ['WordPress'] },
    { name: 'Pantheon', category: 'hosting', headers: { 'x-pantheon-styx-hostname': present } },
    { name: 'Automattic VIP / WordPress.com', category: 'hosting', headers: { 'x-hacker': /automattic/i }, implies: ['WordPress'] },
    { name: 'Cloudflare Pages', category: 'hosting', headers: { 'cf-pages-version': present } },
    { name: 'Azure App Service', category: 'hosting', cookies: [/^ARRAffinity$/, /^ARRAffinitySameSite$/] },
    { name: 'Google Cloud', category: 'hosting', headers: { server: /^Google Frontend$/i, 'x-cloud-trace-context': present, via: /^1\.1 google$/ } },

    // ---------- Web servers ----------
    { name: 'Nginx', category: 'web-server', headers: { server: /^nginx(?:\/([\d.]+))?/i } },
    { name: 'Apache HTTP Server', category: 'web-server', headers: { server: /^Apache(?:\/([\d.]+))?(?:\s|$)/ } },
    { name: 'Microsoft IIS', category: 'web-server', headers: { server: /^Microsoft-IIS(?:\/([\d.]+))?/i } },
    { name: 'LiteSpeed', category: 'web-server', headers: { server: /^LiteSpeed/i, 'x-litespeed-cache': present } },
    { name: 'OpenResty', category: 'web-server', headers: { server: /^openresty(?:\/([\d.]+))?/i } },
    { name: 'Caddy', category: 'web-server', headers: { server: /^Caddy$/i } },
    { name: 'Envoy', category: 'web-server', headers: { server: /^envoy$/i, 'x-envoy-upstream-service-time': present } },

    // ---------- Backend languages and frameworks ----------
    { name: 'PHP', category: 'backend', headers: { 'x-powered-by': /\bPHP(?:\/([\d.]+))?/i }, cookies: [/^PHPSESSID$/] },
    { name: 'ASP.NET', category: 'backend', headers: { 'x-powered-by': /^ASP\.NET$/i, 'x-aspnet-version': /([\d.]+)/, 'x-aspnetmvc-version': present }, cookies: [/^ASP\.NET_SessionId$/, /^\.AspNetCore\./, /^__RequestVerificationToken/] },
    { name: 'Express', category: 'backend', headers: { 'x-powered-by': /^Express$/i }, implies: ['Node.js'] },
    { name: 'Node.js', category: 'backend' },
    { name: 'Ruby on Rails', category: 'backend', meta: { 'csrf-param': /^authenticity_token$/ } },
    { name: 'Django', category: 'backend', cookies: [/^csrftoken$/, /^django_language$/], html: [/name=["']csrfmiddlewaretoken["']/] },
    { name: 'Laravel', category: 'backend', cookies: [/^laravel_session$/], implies: ['PHP'] },
    { name: 'Java', category: 'backend', cookies: [/^JSESSIONID$/] },
    { name: 'Phusion Passenger', category: 'backend', headers: { 'x-powered-by': /Phusion Passenger/i, server: /Phusion_Passenger/i } },

    // ---------- Video ----------
    { name: 'YouTube', category: 'video', assets: [/\/\/www\.youtube(?:-nocookie)?\.com\/(?:embed|iframe_api)/] },
    { name: 'Vimeo', category: 'video', assets: [/\/\/player\.vimeo\.com\//] },
    { name: 'Wistia', category: 'video', assets: [/\/\/fast\.wistia\.(?:com|net)\//] },
    { name: 'Vidyard', category: 'video', assets: [/\/\/play\.vidyard\.com\//] },
    { name: 'JW Player', category: 'video', assets: [/\/\/(?:cdn|content|ssl)\.jwplayer\.com\//, /\/\/cdn\.jwplayer\.com\/libraries\//] },
    { name: 'Mux', category: 'video', assets: [/\/\/stream\.mux\.com\//, /\/\/cdn\.jsdelivr\.net\/npm\/@mux\//] },

    // ---------- Accessibility ----------
    { name: 'accessiBe', category: 'accessibility', assets: [/\/\/acsbapp\.com\//, /\/\/acsbap\.com\//] },
    { name: 'UserWay', category: 'accessibility', assets: [/\/\/cdn\.userway\.org\//] },
    { name: 'AudioEye', category: 'accessibility', assets: [/\/\/wsmcdn\.audioeye\.com\//] },
    { name: 'EqualWeb', category: 'accessibility', assets: [/\/\/cdn\.equalweb\.com\//] },

    // ---------- Maps ----------
    { name: 'Google Maps', category: 'maps', assets: [/\/\/maps\.googleapis\.com\/maps\/api\/js/, /\/\/www\.google\.com\/maps\/embed/] },
    { name: 'Mapbox', category: 'maps', assets: [/\/\/api\.mapbox\.com\/mapbox-gl-js\//, /\/mapbox-gl(?:@([\d.]+))?\/dist\//] },
    { name: 'Leaflet', category: 'maps', assets: [/\/leaflet(?:@([\d.]+))?\/dist\/leaflet/, /\/leaflet\/([\d.]+)\/leaflet/] },

    // ---------- Forms and scheduling ----------
    { name: 'Typeform', category: 'forms-scheduling', assets: [/\/\/embed\.typeform\.com\//] },
    { name: 'Calendly', category: 'forms-scheduling', assets: [/\/\/assets\.calendly\.com\//] },
    { name: 'Jotform', category: 'forms-scheduling', assets: [/\/\/form\.jotform\.com\//, /\/\/cdn\.jotfor\.ms\//] },
    { name: 'Gravity Forms', category: 'forms-scheduling', assets: [/\/wp-content\/plugins\/gravityforms\//], implies: ['WordPress'] },
    { name: 'Contact Form 7', category: 'forms-scheduling', assets: [/\/wp-content\/plugins\/contact-form-7\//], implies: ['WordPress'] },
    { name: 'Tally', category: 'forms-scheduling', assets: [/\/\/tally\.so\/widgets\/embed\.js/] },
    { name: 'Chili Piper', category: 'forms-scheduling', assets: [/\/\/js\.chilipiper\.com\//] },

    // ---------- Translation ----------
    { name: 'Weglot', category: 'translation', assets: [/\/\/cdn\.weglot\.com\//] },
    { name: 'Localize', category: 'translation', assets: [/\/\/global\.localizecdn\.com\//] },
    { name: 'Transcend', category: 'consent', assets: [/\/\/transcend-cdn\.com\//] },
    { name: 'Google Translate widget', category: 'translation', assets: [/\/\/translate\.google\.com\/translate_a\/element\.js/] },
    { name: 'WPML', category: 'translation', meta: { generator: /^WPML ver:([\d.]+)/i }, assets: [/\/wp-content\/plugins\/sitepress-multilingual-cms\//], implies: ['WordPress'] },
];

