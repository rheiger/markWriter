# Offline components

```plantuml
@startuml
component Gateway
component Service
component Storage
Gateway --> Service: Calls
Service --> Storage: Writes
@enduml
```
