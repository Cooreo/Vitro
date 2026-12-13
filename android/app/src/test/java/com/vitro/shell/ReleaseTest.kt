package com.vitro.shell

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class ReleaseTest {
    @Test fun newestCompatibleStableBuildWins() {
        val feed = JSONArray("""[
            {"tag_name":"v2.0.0","assets":[]},
            {"tag_name":"v1.0.0","prerelease":true,"assets":[{"name":"Vitro-android.apk","size":10,"state":"uploaded"}]},
            {"tag_name":"v0.10.0","assets":[{"name":"Vitro-android.apk","size":10,"state":"uploaded"}]},
            {"tag_name":"v0.9.1","assets":[{"name":"Vitro-android.apk","size":10,"state":"uploaded"}]},
            {"tag_name":"v0.11.1","assets":[{"name":"Vitro-android.apk","size":999999999,"state":"uploaded"}]}
        ]""")
        assertEquals("v0.10.0", newestApk(feed, "0.3.0")?.tag)
        assertNull(newestApk(feed, "0.10.0"))
        assertNull(newestApk(feed, "1.1.0"))
    }
}
