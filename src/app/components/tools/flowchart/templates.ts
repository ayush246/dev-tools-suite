export interface Template { id: string; name: string; icon: string; tree?: boolean; text: string }
export const TEMPLATES: Template[] = [
  { id: 'order', name: 'Customer order', icon: 'local_shipping', text: `Order comes in
Is the payment done?
  No: Send a payment reminder
    Go to Is the payment done
Is the item in stock?
  No: Can we get it this week?
    No: Refund the customer
      End
    Yes: Order it from the supplier
Pack the parcel
Send it to the customer
End` },
  { id: 'complaint', name: 'Customer complaint', icon: 'support_agent', text: `Customer raises a complaint
Listen and say sorry
Write down the details
Can the support team solve it?
  Yes: Solve it now
  No: Call the manager
    Agree a solution with the customer
Is the customer happy?
  No: Go to Call the manager
Close the complaint
End` },
  { id: 'leave', name: 'Leave approval', icon: 'event_available', text: `Employee asks for leave
Is there enough leave balance?
  No: Tell the employee
    End
Does the manager approve?
  No: Discuss other dates
    Go to Employee asks for leave
Update the leave record
Tell the employee and the team
End` },
  { id: 'purchase', name: 'Purchase approval', icon: 'shopping_cart', text: `Department raises a request
Get three quotations
What is the amount?
  Up to 1,000: Department head approves
  Above 1,000: Finance head approves
Send the order to the supplier
Are the goods correct?
  No: Return the goods
    Go to Send the order
Pay the invoice
End` },
  { id: 'onboarding', name: 'New employee', icon: 'person_add', text: `Offer is accepted
Prepare laptop and accounts
Are the documents complete?
  No: Ask for the missing ones
Welcome on the first day
Meet the team and a mentor
Set goals for the first month
Is the first month going well?
  No: Agree extra support
Confirm the role
End` },
  { id: 'org', name: 'Organisation chart', icon: 'account_tree', tree: true, text: `Managing Director
  Head of Sales
    Sales team
    Customer support
  Head of Product
    Design
    Engineering
  Head of Operations
    Finance
    People` },
];
