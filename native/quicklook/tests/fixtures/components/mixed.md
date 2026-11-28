# Mixed diagrams and shared slot limit

## Component

```plantuml
@startuml
component Gateway
component Service
component Storage
Gateway --> Service: Calls
Service --> Storage: Writes
@enduml
```

## Mermaid

```mermaid
flowchart LR
  Draft --> Reviewed
```

## DOT

```dot
digraph { Queue -> Worker }
```

## DBML

```dbml
Table tasks {
  id int [pk]
}
```

## Fifth diagram retains source

```plantuml
@startuml
component Recovery
component Storage
Recovery --> Storage: FifthSlotSentinel
@enduml
```
