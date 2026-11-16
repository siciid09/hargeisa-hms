import type { NextRequest } from 'next/server';
import { requireAnyPermission, requirePermission, checkPermission } from '@/lib/authorization';
import type { PermissionCode } from '@/lib/authorization.types';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import * as insurance from './insurance.service';

type RouteContext = { params?: Promise<{ path?: string[] }> };

async function body(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Request body must be a JSON object.');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}

const perm = {
  providersRead: PERMISSIONS.PAYERS.READ,
  providersCreate: PERMISSIONS.PAYERS.CREATE,
  providersUpdate: PERMISSIONS.PAYERS.UPDATE,
  providersDeactivate: PERMISSIONS.PAYERS.DEACTIVATE,
  policiesRead: PERMISSIONS.PATIENT_COVERAGES.READ,
  policiesCreate: PERMISSIONS.PATIENT_COVERAGES.CREATE,
  policiesUpdate: PERMISSIONS.PATIENT_COVERAGES.UPDATE,
  policiesActivate: PERMISSIONS.PATIENT_COVERAGES.ACTIVATE,
  policiesDeactivate: PERMISSIONS.PATIENT_COVERAGES.DEACTIVATE,
  policiesCancel: PERMISSIONS.PATIENT_COVERAGES.CANCEL,
  eligibilityRead: PERMISSIONS.INSURANCE_ELIGIBILITY.READ,
  eligibilityCheck: PERMISSIONS.INSURANCE_ELIGIBILITY.CHECK,
  claimsRead: PERMISSIONS.CLAIMS.READ,
  claimsCreate: PERMISSIONS.CLAIMS.CREATE,
  claimsUpdate: PERMISSIONS.CLAIMS.UPDATE,
  claimsSubmit: PERMISSIONS.CLAIMS.SUBMIT,
  claimsApprove: PERMISSIONS.CLAIMS.APPROVE,
  claimsReject: PERMISSIONS.CLAIMS.REJECT,
  claimsCancel: PERMISSIONS.CLAIMS.CANCEL,
} as const;

export async function handleInsuranceRequest(req: NextRequest, context?: RouteContext) {
  try {
    const path=(await context?.params)?.path??[];
    const [resource,first,second,third]=path;
    const method=req.method.toUpperCase();
    let permission: PermissionCode;
    let execute:(auth:Awaited<ReturnType<typeof requirePermission>>)=>Promise<unknown>;
    if(!resource||resource==='overview'){
      if(method!=='GET')throw new ValidationError('Insurance overview only supports GET.');
      const auth=await requireAnyPermission(req,[perm.providersRead,perm.policiesRead,perm.eligibilityRead,perm.claimsRead]);
      const claimPermission=await checkPermission(req,perm.claimsRead);
      return successResponse(await insurance.overview(auth,claimPermission.allowed));
    }
    if(resource==='patients'&&!first&&method==='GET'){
      permission=perm.policiesRead;execute=(auth)=>insurance.listPatients(auth,req.nextUrl.searchParams);
    }else if(resource==='providers'&&!first&&method==='GET'){
      permission=perm.providersRead;execute=(auth)=>insurance.listProviders(auth,req.nextUrl.searchParams);
    }else if(resource==='providers'&&!first&&method==='POST'){
      permission=perm.providersCreate;execute=async(auth)=>insurance.createProvider(auth,await body(req));
    }else if(resource==='providers'&&first&&!second&&method==='GET'){
      permission=perm.providersRead;execute=(auth)=>insurance.getProvider(auth,first);
    }else if(resource==='providers'&&first&&!second&&method==='PATCH'){
      permission=perm.providersUpdate;execute=async(auth)=>insurance.updateProvider(auth,first,await body(req));
    }else if(resource==='providers'&&first&&second==='actions'&&third&&method==='POST'){
      if(!['activate','deactivate'].includes(third))throw new ValidationError('Unsupported provider action.');
      permission=perm.providersDeactivate;execute=async(auth)=>insurance.providerAction(auth,first,third as 'activate'|'deactivate');
    }else if(resource==='policies'&&!first&&method==='GET'){
      permission=perm.policiesRead;execute=(auth)=>insurance.listPolicies(auth,req.nextUrl.searchParams);
    }else if(resource==='policies'&&!first&&method==='POST'){
      permission=perm.policiesCreate;execute=async(auth)=>insurance.createPolicy(auth,await body(req));
    }else if(resource==='policies'&&first&&!second&&method==='GET'){
      permission=perm.policiesRead;execute=(auth)=>insurance.getPolicy(auth,first);
    }else if(resource==='policies'&&first&&!second&&method==='PATCH'){
      permission=perm.policiesUpdate;execute=async(auth)=>insurance.updatePolicy(auth,first,await body(req));
    }else if(resource==='policies'&&first&&second==='actions'&&third&&method==='POST'){
      if(third==='activate'){permission=perm.policiesActivate;execute=(auth)=>insurance.policyAction(auth,first,'activate');}
      else if(third==='deactivate'){permission=perm.policiesDeactivate;execute=(auth)=>insurance.policyAction(auth,first,'deactivate');}
      else if(third==='cancel'){permission=perm.policiesCancel;execute=(auth)=>insurance.policyAction(auth,first,'cancel');}
      else throw new ValidationError('Unsupported policy action.');
    }else if(resource==='eligibility'&&!first&&method==='GET'){
      permission=perm.eligibilityRead;execute=(auth)=>insurance.listEligibility(auth,req.nextUrl.searchParams);
    }else if(resource==='eligibility'&&!first&&method==='POST'){
      permission=perm.eligibilityCheck;execute=async(auth)=>insurance.createEligibility(auth,await body(req));
    }else if(resource==='claims'&&first==='invoices'&&!second&&method==='GET'){
      permission=perm.claimsCreate;execute=(auth)=>insurance.listClaimInvoices(auth,req.nextUrl.searchParams);
    }else if(resource==='claims'&&!first&&method==='GET'){
      permission=perm.claimsRead;execute=(auth)=>insurance.listClaims(auth,req.nextUrl.searchParams);
    }else if(resource==='claims'&&!first&&method==='POST'){
      permission=perm.claimsCreate;execute=async(auth)=>insurance.createClaim(auth,await body(req));
    }else if(resource==='claims'&&first&&!second&&method==='GET'){
      permission=perm.claimsRead;execute=(auth)=>insurance.getClaim(auth,first);
    }else if(resource==='claims'&&first&&!second&&method==='PATCH'){
      permission=perm.claimsUpdate;execute=async(auth)=>insurance.updateClaimDraft(auth,first,await body(req));
    }else if(resource==='claims'&&first&&second==='actions'&&third&&method==='POST'){
      const action=third;
      if(action==='submit'){permission=perm.claimsSubmit;execute=async(auth)=>insurance.claimAction(auth,first,'submit',await body(req));}
      else if(action==='accept'||action==='approve'){permission=perm.claimsApprove;execute=async(auth)=>insurance.claimAction(auth,first,action,await body(req));}
      else if(action==='reject'){permission=perm.claimsReject;execute=async(auth)=>insurance.claimAction(auth,first,'reject',await body(req));}
      else if(action==='cancel'){permission=perm.claimsCancel;execute=async(auth)=>insurance.claimAction(auth,first,'cancel',await body(req));}
      else throw new ValidationError('Unsupported claim action.');
    }else{
      throw new ValidationError('Unknown Insurance endpoint.');
    }
    const auth=await requirePermission(req,permission);
    return successResponse(await execute(auth),method==='POST'?201:200);
  }catch(error){return errorResponse(error);}
}
