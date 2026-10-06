import { adminDigests, type Env } from '../../../lib/app';
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => adminDigests(request, env);
