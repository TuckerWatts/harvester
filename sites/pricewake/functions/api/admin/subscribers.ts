import { adminSubscribers, authorized, type Env } from '../../../lib/app';
import { refreshShopPlans } from '../../../lib/shopify';
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
    // Re-check Shopify plans first so shops that canceled drop out of today's digest run.
    if (authorized(request, env)) await refreshShopPlans(env);
    return adminSubscribers(request, env);
};
