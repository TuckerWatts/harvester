import { signup, type Env } from '../../lib/app';
export const onRequestPost: PagesFunction<Env> = ({ request, env }) => signup(request, env);
