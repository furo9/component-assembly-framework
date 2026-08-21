# SDK

The SDK gives components a single, explicit component loop.

- requests enter through a port object
- a component can expose multiple ports
- a port can carry several request actions
- the component behind that port implements all of those actions
- state and requests are treated as immutable by convention
- responses are emitted explicitly
- handlers always return state synchronously
- named async requests return outcomes through the mailbox

Use the API page for the type shapes and the scenarios page for concrete examples.
The split package page shows how a port contract package and a component package work together.
