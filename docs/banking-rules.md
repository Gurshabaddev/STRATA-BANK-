# Simulator rules

A posted movement creates one negative and one positive entry in paise. The journal is permanent. The API derives the actor from a session. The posting function locks accounts in ascending order before checking status, available funds and limits. The treasury is the synthetic offset and can be negative.

- New payees wait 30 minutes. Seed payees are already eligible. NEFT, IMPS, UPI and RTGS labels all use internal routing. RTGS requires ₹2 lakh. Large payments require a login within five minutes and produce a review alert when posted.
- Personal payments default to ₹5 lakh each and ₹10 lakh per day. Business payments default to ₹50 lakh and ₹2 crore. Counter operations default to ₹10 lakh per operation. Withdrawals also use a daily debit ceiling. Limits aggregate by funding account. Incoming cash does not count as an outgoing debit.
- Counter deposits and withdrawals from ₹2 lakh need a branch manager. Corporate payment policies are captured per order. A batch validates in one transaction and each line has its own decision, scheduling and posting lifecycle. Future instructions do not reserve funds. Bank holidays and interbank settlement queues are outside this model.
- Failed posting rolls back the financial subtransaction. The failed order and audit reason survive. Reusing an actor and key with identical data returns the original response. A different payload is rejected. A reasoned reversal requires the receiving account to be able to return the funds.
- Fixed deposits pay simple interest at maturity. Recurring deposits collect each month. Each contribution earns floor(principal × basis points × remaining months / 120000) paise. Failed collections are retried. Loan interest uses the remaining monthly principal. The final scheduled payment absorbs rounding.
- Joint accounts grant the primary holder debit authority and the second holder read access. Closure requires zero balance and no scheduled or pending payment or linked active deposit, loan or outstanding card debt.

## Product servicing

- Fixed and recurring applications retain the requested contribution and term. After approval and activation, a customer must fund the product from an eligible account in the same branch. Posting and the transition to Funded commit together.
- A loan is eligible if the calculated monthly payment plus stated monthly obligations is at most half of stated income and the funding account has no overdue instalments. A changed rate requires reassessment. Approval rechecks arrears and requires a manager independent of the creator and verifier. The model uses fictional self-reported data.
- The scheduler attempts automatic collection of the oldest due unpaid instalment, once per day after a failure. It records a reason, notifies any personal account holders and preserves the debt. Personal customers can disable the mandate or pay the next instalment explicitly. A stale instalment number is rejected. The last payment closes the loan.
- Debit purchases reduce the linked balance. Credit purchases post against a simulated merchant clearing account and accrue debt. Payments apply to oldest bills first. Prior-month unbilled debt is due on the 20th. A one-time 1.5% charge applies to the unpaid amount after the due date, rounded down with a minimum of one paisa. This is a simplified test policy.
- The reporting chart groups the immutable journal into nine accounts. Interest and charges are separated in gl_lines. The guard checks each journal and the trial balance. A synthetic treasury backs issuance and redemption.
- Risk scores consider value, debit frequency, recent payee activation and the share of funds spent. They are deterministic test rules. Staff review alerts and append case notes.

## Business simulation

Statement comparison accepts up to 500 signed reference amounts per import. Internal credits and debits under the same reference are netted for the selected organisation. Payments support up to 100 lines. Trade cases record the branch decision for a letter of credit or guarantee. FX quotes use illustrative INR prices, valid for 15 minutes, with a separate checker. Neither workflow settles foreign currency or issues a binding instrument. Owner-issued balance keys expire in 90 days and require continued owner access.
