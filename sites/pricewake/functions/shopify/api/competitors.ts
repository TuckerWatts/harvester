import { type Env } from '../../../lib/app';
import { shopifySaveCompetitors } from '../../../lib/shopify';
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => shopifySaveCompetitors(request, env);
