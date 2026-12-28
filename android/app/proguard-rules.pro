# kotlinx.serialization keeps what it needs through its own rules; keep the app's API models by name for clear errors.
-keepclassmembers class ng.craft.app.data.** { *; }
