import { unsubscribe, type Env } from '../../lib/app';
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => unsubscribe(request, env);
