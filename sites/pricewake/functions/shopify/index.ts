import { type Env } from '../../lib/app';
import { shopifyAppPage } from '../../lib/shopify';
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => shopifyAppPage(request, env);
