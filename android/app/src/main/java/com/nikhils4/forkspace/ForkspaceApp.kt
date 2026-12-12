package com.nikhils4.forkspace

import android.app.Application

/** Holds the one link to the Mac for the whole process, so turning the phone doesn't drop it. */
class ForkspaceApp : Application() {
    val link: Link by lazy { Link(this) }
}
