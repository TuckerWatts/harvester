import { adminStats, type Env } from '../../../lib/app';
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => adminStats(request, env);
