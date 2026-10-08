import { type Env } from '../../lib/app';
import { shopifyWebhook } from '../../lib/shopify';
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => shopifyWebhook(request, env);
