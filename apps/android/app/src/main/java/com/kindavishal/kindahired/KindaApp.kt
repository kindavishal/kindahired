package com.kindavishal.kindahired

import android.app.Application
import android.content.Context
import com.kindavishal.kindahired.data.Api
import com.kindavishal.kindahired.push.AlertSync
import com.kindavishal.kindahired.push.Notifier
import com.kindavishal.kindahired.push.Push

class KindaApp : Application() {
    lateinit var api: Api
        private set

    override fun onCreate() {
        super.onCreate()
        api = Api(this)
        Notifier.createChannels(this)
        Push.init(this)
        AlertSync.schedule(this)
    }
}

val Context.api: Api get() = (applicationContext as KindaApp).api
