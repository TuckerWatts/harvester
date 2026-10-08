import { type Env } from '../../../lib/app';
import { shopifyState } from '../../../lib/shopify';
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => shopifyState(request, env);
