package com.nikhils4.forkspace.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * The iPhone app's SF Symbols, by name, as Material icons. Screens use the same names as the
 * Swift code (sym("hand.raised.fill")), so the two apps stay easy to compare line by line.
 */
fun sym(name: String): ImageVector = when (name) {
    "eraser" -> Icons.Rounded.CleaningServices
    "return" -> Icons.AutoMirrored.Rounded.KeyboardReturn
    "doc.on.clipboard" -> Icons.Rounded.ContentPaste
    "ellipsis.circle" -> Icons.Rounded.MoreHoriz
    "arrow.counterclockwise" -> Icons.Rounded.Replay
    "antenna.radiowaves.left.and.right" -> Icons.Rounded.WifiTethering
    "arrow.clockwise" -> Icons.Rounded.Refresh
    "arrow.down" -> Icons.Rounded.ArrowDownward
    "arrow.down.circle.fill" -> Icons.Rounded.ArrowCircleDown
    "arrow.left.and.right.text.vertical" -> Icons.Rounded.WrapText
    "arrow.right.square.fill" -> Icons.AutoMirrored.Rounded.ExitToApp
    "arrow.triangle.branch" -> Icons.Rounded.CallSplit
    "arrow.triangle.merge" -> Icons.Rounded.MergeType
    "arrow.triangle.pull" -> Icons.Rounded.AltRoute
    "arrow.turn.down.right" -> Icons.Rounded.SubdirectoryArrowRight
    "arrow.right" -> Icons.AutoMirrored.Rounded.ArrowForward
    "arrow.up" -> Icons.Rounded.ArrowUpward
    "arrow.up.right", "arrow.up.right.square" -> Icons.AutoMirrored.Rounded.OpenInNew
    "arrow.uturn.backward" -> Icons.AutoMirrored.Rounded.Undo
    "bell" -> Icons.Rounded.NotificationsNone
    "bookmark" -> Icons.Rounded.BookmarkBorder
    "camera" -> Icons.Rounded.PhotoCamera
    "chart.bar" -> Icons.Outlined.BarChart
    "chart.bar.fill" -> Icons.Rounded.BarChart
    "checklist" -> Icons.Rounded.Checklist
    "checkmark" -> Icons.Rounded.Check
    "checkmark.circle" -> Icons.Rounded.CheckCircleOutline
    "checkmark.circle.fill" -> Icons.Rounded.CheckCircle
    "checkmark.seal", "checkmark.seal.fill" -> Icons.Rounded.Verified
    "checkmark.square.fill" -> Icons.Rounded.CheckBox
    "chevron.down" -> Icons.Rounded.KeyboardArrowDown
    "chevron.left" -> Icons.AutoMirrored.Rounded.KeyboardArrowLeft
    "chevron.right" -> Icons.AutoMirrored.Rounded.KeyboardArrowRight
    "chevron.up" -> Icons.Rounded.KeyboardArrowUp
    "chevron.up.chevron.down" -> Icons.Rounded.UnfoldMore
    "circle" -> Icons.Rounded.RadioButtonUnchecked
    "circle.dotted", "circle.dotted.circle" -> Icons.Rounded.Pending
    "clock" -> Icons.Rounded.Schedule
    "diff.wrap" -> Icons.Rounded.Difference
    "doc", "doc.text" -> Icons.AutoMirrored.Rounded.InsertDriveFile
    "doc.badge.plus" -> Icons.Rounded.NoteAdd
    "doc.on.doc" -> Icons.Rounded.ContentCopy
    "doc.zipper" -> Icons.Rounded.FolderZip
    "ellipsis" -> Icons.Rounded.MoreHoriz
    "ellipsis.bubble" -> Icons.Rounded.MoreHoriz
    "exclamationmark.circle.fill" -> Icons.Rounded.Error
    "exclamationmark.square.fill" -> Icons.Rounded.PriorityHigh
    "exclamationmark.triangle", "exclamationmark.triangle.fill" -> Icons.Rounded.Warning
    "folder" -> Icons.Outlined.Folder
    "folder.badge.plus" -> Icons.Rounded.CreateNewFolder
    "folder.fill" -> Icons.Rounded.Folder
    "graduationcap" -> Icons.Rounded.School
    "house" -> Icons.Outlined.Home
    "house.fill" -> Icons.Rounded.Home
    "folder.fill.badge.gearshape" -> Icons.Rounded.FolderSpecial
    "forward" -> Icons.Rounded.FastForward
    "gearshape" -> Icons.Rounded.Settings
    "hand.raised.fill" -> Icons.Rounded.PanTool
    "laptopcomputer" -> Icons.Rounded.Laptop
    "largecircle.fill.circle" -> Icons.Rounded.RadioButtonChecked
    "line.3.horizontal.decrease.circle" -> Icons.Rounded.FilterList
    "link" -> Icons.Rounded.Link
    "lock.fill" -> Icons.Rounded.Lock
    "minus" -> Icons.Rounded.Remove
    "minus.circle" -> Icons.Rounded.RemoveCircleOutline
    "minus.square.fill" -> Icons.Rounded.IndeterminateCheckBox
    "bolt.fill" -> Icons.Rounded.Bolt
    "moon.zzz.fill" -> Icons.Rounded.Bedtime
    "note.text" -> Icons.AutoMirrored.Rounded.Notes
    "paintpalette", "paintpalette.fill" -> Icons.Rounded.Palette
    "paperclip" -> Icons.Rounded.AttachFile
    "pause.circle.fill" -> Icons.Rounded.PauseCircle
    "pencil" -> Icons.Rounded.Edit
    "pencil.and.list.clipboard" -> Icons.Rounded.EditNote
    "person", "person.fill" -> Icons.Rounded.Person
    "person.2", "person.2.fill" -> Icons.Rounded.People
    "person.3", "person.3.fill" -> Icons.Rounded.Groups
    "photo.on.rectangle" -> Icons.Rounded.PhotoLibrary
    "play.circle.fill" -> Icons.Rounded.PlayCircle
    "play.fill" -> Icons.Rounded.PlayArrow
    "plus" -> Icons.Rounded.Add
    "plus.circle.fill" -> Icons.Rounded.AddCircle
    "plus.circle" -> Icons.Outlined.AddCircleOutline
    "desktopcomputer" -> Icons.Rounded.DesktopMac
    "plus.square.fill" -> Icons.Rounded.AddBox
    "plusminus" -> Icons.Rounded.Difference
    "point.3.connected.trianglepath.dotted" -> Icons.Rounded.Hub
    "qrcode.viewfinder" -> Icons.Rounded.QrCodeScanner
    "questionmark.bubble", "questionmark.bubble.fill" -> Icons.Rounded.LiveHelp
    "questionmark.folder" -> Icons.Rounded.FolderOff
    "photo" -> Icons.Rounded.Image
    "safari" -> Icons.Rounded.Explore
    "square.and.arrow.up" -> Icons.Rounded.Share
    "shield.lefthalf.filled" -> Icons.Rounded.Shield
    "sidebar.left" -> Icons.Rounded.Menu
    "sparkle", "sparkles" -> Icons.Rounded.AutoAwesome
    "square" -> Icons.Rounded.CheckBoxOutlineBlank
    "square.and.pencil" -> Icons.Rounded.EditNote
    "square.stack.3d.up" -> Icons.Rounded.Layers
    "stop.fill" -> Icons.Rounded.Stop
    "terminal" -> Icons.Rounded.Terminal
    "text.alignleft" -> Icons.AutoMirrored.Rounded.Notes
    "text.bubble", "text.bubble.fill" -> Icons.AutoMirrored.Rounded.Chat
    "text.quote" -> Icons.Rounded.FormatQuote
    "trash" -> Icons.Rounded.Delete
    "wand.and.stars" -> Icons.Rounded.AutoFixHigh
    "wifi.slash" -> Icons.Rounded.WifiOff
    "wrench.and.screwdriver" -> Icons.Rounded.Build
    "timer" -> Icons.Rounded.Timer
    "sun.max" -> Icons.Rounded.WbSunny
    "moon.stars" -> Icons.Rounded.NightsStay
    "cloud" -> Icons.Rounded.Cloud
    "cloud.fog" -> Icons.Rounded.Dehaze
    "cloud.rain" -> Icons.Rounded.WaterDrop
    "cloud.snow" -> Icons.Rounded.AcUnit
    "cloud.bolt.rain" -> Icons.Rounded.Thunderstorm
    "bell.fill" -> Icons.Rounded.Notifications
    "pause.fill" -> Icons.Rounded.Pause
    "list.bullet.clipboard" -> Icons.AutoMirrored.Rounded.Assignment
    "magnifyingglass" -> Icons.Rounded.Search
    "xmark" -> Icons.Rounded.Close
    "xmark.circle", "xmark.circle.fill" -> Icons.Rounded.Cancel
    "xmark.octagon" -> Icons.Rounded.Report
    else -> Icons.Rounded.Circle
}
