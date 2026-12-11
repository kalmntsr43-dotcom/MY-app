/** Day-based activation durations, not recurring billing. */
export const SUBSCRIPTION_PLANS=[
  {id:'monthly',label:'اشتراك شهري',days:30},
  {id:'annual',label:'اشتراك سنوي',days:365},
] as const
export function subscriptionDurationLabel(days:number):string{
  const plan=SUBSCRIPTION_PLANS.find(row=>row.days===days)
  return plan?plan.label+' — '+days+' يومًا':days+' يومًا (مدة مخصصة)'
}
export function parseActivationDuration(value:string):number{
  if(!/^\d+$/.test(value.trim()))throw new Error('مدة الكود يجب أن تكون بين يوم واحد و3650 يوماً.')
  const days=Number(value)
  if(!Number.isInteger(days)||days<1||days>3650)throw new Error('مدة الكود يجب أن تكون بين يوم واحد و3650 يوماً.')
  return days
}
