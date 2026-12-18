# Android app: kept in step with the iPhone app

The Android app (Kotlin, Jetpack Compose) has the same features, copy and design as `ios/Forkspace`.
Every phone change ships to both apps in the same release.

## One Swift file, one Kotlin file
`ios/Forkspace/AgentView.swift` is `android/app/src/main/java/com/nikhils4/forkspace/ui/AgentView.kt`, and so on.
Keep the Swift structure, names, order of sections and comments, so the two are easy to compare.

## Shared pieces (use these, don't redraw them)
- Colours: `C.page`, `C.panel`, `C.raised`, `C.line`, `C.text`, `C.dim`, `C.accent`, `C.add`, `C.del`, `C.amber`,
  `C.secondary` (iOS `.secondary`), `C.tertiary`. Never hard-code a colour.
- Fonts: `fs(Fs.body)` for `.font(.fs(.body))`, `fsMono(Fs.footnote)` for `.fsMono(.footnote)`.
  Weight: `fs(Fs.subheadline).copy(fontWeight = FontWeight.SemiBold)`.
- Icons: `sym("hand.raised.fill")` takes the SF Symbol name from the Swift code (Sym.kt).
- iOS points are dp; text points are already in Fs.
- Kit.kt: `PageBar` (navigation bar), `Sheet` (a .sheet), `ListSection` + `ListRow` (inset grouped List),
  `Confirm` (confirmationDialog and alert), `Menu` (Menu with submenus), `RoundIcon`, `BarButton`.
- Composer.kt: `ComposerField` + `ComposerState` for every message box: `clear()` starts a new one, so late words from
  the keyboard or dictation can't come back. Sending.kt: what's on its way, and what didn't go.
- Theme.kt: `StageStyle`, `StageDot`, `StagePill`, `Chip`, `DiffChip`, `Modifier.card()`, `Fmt`, `EmptyNote`,
  `HScroll`, `Spinner` (ProgressView mini).
- App.kt: `LocalLink.current` (the Link), `LocalRouter.current` (Router: `open(Route.Agent(id))`, `back()`,
  `compose = ComposeRequest(...)`, `drawer`), `ConnectionBar`.
- Link.kt has every Link.swift function with the same name. Models.kt has every model.
- State: `remember { mutableStateOf(...) }` for @State. Sheets are `if (x != null) XSheet(...) { x = null }`.

## Mapping
| iOS | Android |
| --- | --- |
| `List` `.insetGrouped` | `LazyColumn` of `ListSection` / `ListRow` |
| `.sheet` | `Sheet(...)` |
| `.fullScreenCover` | a full-screen `Dialog` (`usePlatformDefaultWidth = false`), with a close button and back (Tour.kt) |
| `TabView` `.page` | `HorizontalPager` |
| `.confirmationDialog`, `.alert` | `Confirm(...)` |
| `Menu`, `.contextMenu` | `Menu(...)`; context menus open on long press |
| `.swipeActions` | `SwipeRow` (Swipe.kt) in a `SwipeBoard`, and the same actions in the long-press menu |
| the new agent `.sheet` | a full page over the app (App.kt), with Cancel and back |
| `Toggle` | `Switch` with `C.accent` checked track |
| `Picker` (menu) | `Menu` showing the choice with a check |
| `.refreshable` | `PullToRefreshBox` |
| `ViewThatFits` | `BoxWithConstraints` / measure, pick the first that fits |
| `UIPasteboard` | `LocalClipboardManager` |
| `UIImpactFeedbackGenerator` | `Haptics` |
| `.accessibilityLabel` | `contentDescription` / `semantics` |

## Copy
Every user-facing string is copied exactly from the Swift file. Where iOS names an Apple thing, Android
says the Android one: Face ID is "fingerprint or face unlock", iPhone is "phone", Photos is "photos".

## Checking
`./gradlew :app:compileDebugKotlin` must pass. Screens are checked in the emulator against the
iPhone simulator, in demo mode: `adb shell am start -n com.nikhils4.forkspace/.MainActivity --es args "-demo -agent a1"`.
