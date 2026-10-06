import { digestPage, type Env } from '../../../lib/app';
export const onRequestGet: PagesFunction<Env> = ({ request, env, params }) => digestPage(env, String(params.token), new URL(request.url).origin);
