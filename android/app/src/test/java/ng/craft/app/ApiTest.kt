package ng.craft.app

import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import ng.craft.app.data.Api
import ng.craft.app.data.ApiException
import ng.craft.app.data.TokenPair
import ng.craft.app.data.Tokens
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class MemoryTokens(var pair: TokenPair? = null) : Tokens {
    override fun load() = pair
    override fun save(pair: TokenPair) { this.pair = pair }
    override fun clear() { pair = null }
}

/** The API client against a stand-in server: sign-in, refreshing an expired access token, and errors. */
class ApiTest {
    private lateinit var server: MockWebServer

    @Before fun start() { server = MockWebServer(); server.start() }
    @After fun stop() { server.close() }

    private fun json(code: Int, body: String) = MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()
    private fun api(tokens: Tokens) = Api(server.url("/").toString(), tokens, clientTag = "android/9.9")

    @Test fun signInStoresTheTokens() = runTest {
        server.enqueue(json(200, """{"access_token":"cat_1","refresh_token":"crt_1","token_type":"Bearer","expires_in":3600}"""))
        val tokens = MemoryTokens()
        val api = api(tokens)
        api.signIn("a@b.ng", "123456", "Pixel")
        assertEquals("cat_1", tokens.pair?.access_token)
        assertTrue(api.signedIn.value)
        val req = server.takeRequest()
        assertEquals("/api/v1/auth/token", req.url.encodedPath)
        assertEquals("android/9.9", req.headers["X-Craft-Client"])
        assertTrue(req.body!!.utf8().contains("\"code\":\"123456\""))
    }

    @Test fun anExpiredAccessTokenIsRefreshedOnceAndTheCallRepeated() = runTest {
        val tokens = MemoryTokens(TokenPair("cat_old", "crt_old"))
        server.enqueue(json(401, """{"error":{"code":"unauthorized","message":"Please sign in again."}}"""))
        server.enqueue(json(200, """{"access_token":"cat_new","refresh_token":"crt_new","token_type":"Bearer","expires_in":3600}"""))
        server.enqueue(json(200, """{"campaigns":[{"campaign_id":"cmp_1","stage":"offer_approval"}]}"""))
        val list = api(tokens).campaigns()
        assertEquals("cmp_1", list.single().campaign_id)
        assertEquals("Bearer cat_old", server.takeRequest().headers["Authorization"])
        val refresh = server.takeRequest()
        assertEquals("/api/v1/auth/refresh", refresh.url.encodedPath)
        assertTrue(refresh.body!!.utf8().contains("crt_old"))
        assertEquals("Bearer cat_new", server.takeRequest().headers["Authorization"])
        assertEquals("crt_new", tokens.pair?.refresh_token)
    }

    @Test fun aRefusedRefreshSignsTheOwnerOut() = runTest {
        val tokens = MemoryTokens(TokenPair("cat_old", "crt_old"))
        server.enqueue(json(401, """{"error":{"code":"unauthorized","message":"Please sign in again."}}"""))
        server.enqueue(json(400, """{"error":{"code":"auth","message":"This sign-in was ended for safety. Please sign in again."}}"""))
        val api = api(tokens)
        try { api.me(); fail("should have been refused") } catch (e: ApiException) { assertEquals(401, e.status) }
        assertNull(tokens.pair)
        assertFalse(api.signedIn.value)
    }

    @Test fun aRefusalCarriesTheServersPlainMessage() = runTest {
        server.enqueue(json(409, """{"error":{"code":"refused","message":"Star at least one hook first."}}"""))
        try { api(MemoryTokens(TokenPair("cat", "crt"))).writeAds("cmp_1"); fail("should have been refused") } catch (e: ApiException) {
            assertEquals("Star at least one hook first.", e.message)
            assertEquals("refused", e.code)
        }
    }

    @Test fun campaignViewsParse() = runTest {
        server.enqueue(json(200, """{"campaign_id":"cmp_1","stage":"offer_approval","step_label":"Choose an offer","next_step":"Pick one","owner_action":"act",
            "job":{"stage":"offers","status":"done","message":null},"offers":[{"id":"off_1","title":"Bundle","what_customer_gets":"Two bags","price_ngn":20000,"extra_cost_ngn":0,"approved":false,"margin_ngn":9000,"warning":null,"new_field":1}],
            "angles":[],"hooks":[]}"""))
        val c = api(MemoryTokens(TokenPair("cat", "crt"))).campaign("cmp_1")
        assertEquals("act", c.owner_action)
        assertEquals(9000.0, c.offers.single().margin_ngn!!, 0.0)
    }
}
