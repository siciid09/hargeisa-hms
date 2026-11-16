import { NextRequest } from 'next/server';
import { dietaryEligibleWardUpdateHandler } from '@/modules/dietary/dietary.controller';
type Context={params:Promise<{eligibleWardId:string}>};
export async function PATCH(req:NextRequest,context:Context){return dietaryEligibleWardUpdateHandler(req,(await context.params).eligibleWardId);}
