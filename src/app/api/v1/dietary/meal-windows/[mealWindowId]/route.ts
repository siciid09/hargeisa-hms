import { NextRequest } from 'next/server';
import { dietaryMealWindowUpdateHandler } from '@/modules/dietary/dietary.controller';
type Context={params:Promise<{mealWindowId:string}>};
export async function PATCH(req:NextRequest,context:Context){return dietaryMealWindowUpdateHandler(req,(await context.params).mealWindowId);}
