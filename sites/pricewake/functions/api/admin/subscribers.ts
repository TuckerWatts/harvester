import { adminSubscribers, type Env } from '../../../lib/app';
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => adminSubscribers(request, env);
