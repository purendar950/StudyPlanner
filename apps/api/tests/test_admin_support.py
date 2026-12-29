from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.routers import notifications
from app.services import admin_support as support

pytestmark = pytest.mark.anyio


def student(uid):
    return SimpleNamespace(id=uid, full_name="Two students", username="test")


def request(text="Question about my mock"):
    return support.SupportRequest(clientId=uuid4(), text=text)


def reply(to, *, sender=555, chat=555, mid=40, topic=None, text="Check your saved attempts"):
    room = {"id":chat, "type":"private"}
    return {"message_id":mid,"chat":room,"from":{"id":sender},"text":text,"message_thread_id":topic,
            "reply_to_message":{"message_id":to,"from":{"id":123,"is_bot":True},"chat":room,
                                "text":"Student ID from typed text is ignored"}}


@pytest.fixture
def bot(monkeypatch):
    state = SimpleNamespace(messages=[], cases=[], topics=[], calls=[], forum=False, failed=False, notify=AsyncMock())
    settings = SimpleNamespace(telegram_bot_token="123:test", telegram_admin_chat_ids="-456,555,777",
                               telegram_webhook_secret="secret")
    for mod in (support, support.tg, notifications):
        monkeypatch.setattr(mod,"get_settings",lambda: settings)
    state.settings=settings
    async def send(method, data):
        state.calls.append((method,data))
        if method=="getMe":
            return {"result":{"has_topics_enabled":state.forum}}
        if method=="createForumTopic":
            return {"result":{"message_thread_id":900+len(state.topics)}}
        if method=="sendMessage" and not state.failed:
            return {"ok":True,"result":{"message_id":100+len(state.messages)}}
        return {}
    def table(name):
        return {support.MESSAGES:state.messages,support.TOPICS:state.topics,support.CASES:state.cases}.get(name,[])
    def match(row, filters):
        return all((row.get(k)<int(v[3:]) if v.startswith("lt.") else str(row.get(k))==v[3:])
                   for k,v in filters.items())
    async def select(name,filters,limit,**kwargs):
        return [r for r in reversed(table(name)) if match(r,filters)][:limit],None
    async def insert(name, data, ignore_duplicates, on_conflict):
        assert ignore_duplicates
        if any(all(r[k]==data[k] for k in on_conflict.split(",")) for r in table(name)):
            return []
        row=dict(data,id=len(table(name))+1,created_at="2026-01-01T00:00:00Z")
        table(name).append(row)
        return [row]
    async def update(name, filters, data):
        rows,_=await select(name,filters,1)
        if not rows:
            return []
        rows[0].update(data)
        if name==support.MESSAGES and data["status"]=="sent":
            uid=rows[0]["user_id"]
            state.cases[:]=[x for x in state.cases if x["user_id"]!=uid]
            state.cases.append(dict(user_id=uid,latest=rows[0]["id"],last_student=rows[0]["id"],seen=0,state="pending"))
        return rows
    monkeypatch.setattr(support.db,"select",select)
    monkeypatch.setattr(support.db,"insert",insert)
    monkeypatch.setattr(support.db,"update",update)
    monkeypatch.setattr(support,"bot_call",send)
    monkeypatch.setattr(support,"enforce_rate_limit",AsyncMock())
    monkeypatch.setattr(support.tg,"create_user_notification",state.notify)
    return state


async def test_two_students_replies_out_of_order_do_not_cross(bot):
    a,b=student("alice"),student("bob")
    await support.deliver(a,request("Help A"))
    await support.deliver(b,request("Help B"))
    assert await support.handle_reply(reply(102,mid=71,text="B only"))
    assert await support.handle_reply(reply(101,mid=72,text="A only"))
    for user,expected in [(a,["Help A","A only"]),(b,["Help B","B only"])]:
        thread=(await support.inbox(user))["messages"]
        assert [r["text"] for r in thread]==expected
        assert set(thread[0])=={"sender","text","createdAt","status","id"}
    assert [call.args[0] for call in bot.notify.call_args_list]==["bob","alice"]
    assert "B only" not in str(bot.notify.call_args_list)


async def test_private_topic_reused_by_owner_only(bot):
    bot.forum=True
    for name in ("a","a","b"):
        await support.deliver(student(name),request())
    assert [d["message_thread_id"] for m,d in bot.calls if m=="sendMessage"]==[900,900,901]
    assert await support.handle_reply(reply(101,topic=901))
    assert bot.notify.await_count==0
    assert await support.handle_reply(reply(101,topic=900))
    bot.notify.assert_awaited_once()


async def test_only_configured_private_admin_can_reply_to_the_bot(bot):
    await support.deliver(student("a"),request())
    for msg in [reply(101,sender=812),reply(101,chat=123),reply(312),reply(101,sender=777,chat=777),
                {**reply(101),"chat":{"type":"group","id":555}},reply(101,text="/pending")]:
        await support.handle_reply(msg)
    msg=reply(101)
    msg["reply_to_message"]["from"]["id"]=678
    await support.handle_reply(msg)
    assert len(bot.messages)==1
    bot.notify.assert_not_awaited()


async def test_webhook_secret_and_redelivery(bot):
    body=request()
    user=student("a")
    assert await support.deliver(user,body)==await support.deliver(user,body)
    assert len([m for m,_ in bot.calls if m=="sendMessage"])==1
    req=SimpleNamespace(json=AsyncMock(return_value={"message":reply(101)}))
    with pytest.raises(HTTPException) as exc:
        await notifications.telegram_webhook(req,"wrong")
    assert exc.value.status_code==403
    for _ in range(2):
        assert await notifications.telegram_webhook(req,"secret")=={"ok":True}
    assert len(bot.messages)==2
    bot.notify.assert_awaited_once()


async def test_missing_admin_or_bot_failure_is_not_reported_as_sent(bot):
    bot.settings.telegram_admin_chat_ids="-123"
    with pytest.raises(HTTPException) as exc:
        await support.deliver(student("a"),request())
    assert exc.value.status_code==503 and not bot.calls
    bot.settings.telegram_admin_chat_ids="555"
    bot.failed=True
    assert (await support.deliver(student("a"),request()))["status"]=="failed"
    assert not await support.handle_reply(reply(101))


async def test_message_limit_and_pages_keep_user_scope(bot,monkeypatch):
    monkeypatch.setattr(support,"LIMIT",1)
    user=student("a")
    await support.deliver(user,request("older"))
    await support.deliver(student("b"),request("hidden"))
    await support.deliver(user,request("newer"))
    page=await support.inbox(user)
    assert page["hasMore"] and page["messages"][0]["text"]=="newer"
    older=await support.inbox(user,3)
    assert not older["hasMore"] and older["messages"][0]["text"]=="older"


async def test_account_change_denied_before_sending_or_loading(bot):
    from fastapi import Response
    user=student("bob")
    for operation in (notifications.support_history(Response(),"alice",None,user),
                      notifications.support_send(request(), Response(),"alice",user)):
        with pytest.raises(HTTPException) as exc:
            await operation
        assert exc.value.status_code==403
    assert not bot.calls
    response=Response()
    await notifications.support_send(request(),response,"bob",user)
    assert "no-store" in response.headers["cache-control"]


async def test_group_and_telegram_replays_cannot_reroute_messages(bot):
    msg=request("First")
    await support.deliver(student("a"),msg)
    with pytest.raises(HTTPException) as exc:
        await support.deliver(student("a"),support.SupportRequest(clientId=msg.clientId,text="Changed"))
    assert exc.value.status_code==409
    await support.deliver(student("b"),msg)
    assert len(bot.messages)==2
    bot.settings.telegram_admin_chat_ids="777"
    assert not await support.handle_reply(reply(101))
    assert not await support.handle_reply(reply(101,sender=777,chat=777))
    bot.notify.assert_not_awaited()


async def test_buttons_bound_to_original_and_stale_resolution_refused(bot):
    await support.deliver(student("alice"),request())
    data=next(d for m,d in bot.calls if m=="sendMessage")
    action=data["reply_markup"]["inline_keyboard"][0][1]["callback_data"]
    event={"data":action, "from":{"id":555}, "message":{"chat":{"type":"private","id":555},
           "from":{"id":123,"is_bot":True},"message_id":101}}
    assert await support.callback({**event,"from":{"id":999}})=="Unavailable"
    assert await support.callback({**event,"message":{**event["message"],"message_id":102}})=="Unavailable"
    assert await support.callback(event)=="Updated"
    assert bot.cases[0]["state"]=="resolved" and bot.cases[0]["seen"]==1
    await support.deliver(student("alice"),request("next"))
    assert "latest" in await support.callback(event)
    assert bot.cases[0]["state"]=="pending"


async def test_web_reply_private_idempotent_and_blocked(bot):
    await support.deliver(student("alice"),request())
    await support.deliver(student("bob"),request())
    for _ in range(2):
        await support.web_reply("alice","Your test is ready","same-request")
    assert [m["text"] for m in (await support.inbox(student("alice")))["messages"]][-1]=="Your test is ready"
    assert len((await support.inbox(student("bob")))["messages"])==1
    bot.notify.assert_awaited_once()
    await support.change_case("alice",1,"blocked")
    with pytest.raises(HTTPException) as exc:
        await support.deliver(student("alice"), request())
    assert exc.value.status_code==403


async def test_screenshot_private_and_reject_bad_upload(bot,monkeypatch):
    import base64
    user=student("alice")
    with pytest.raises(HTTPException):
        await support.deliver(user,support.SupportRequest(clientId=uuid4(),text="photo",image="invalid"))
    jpeg=base64.b64encode(b"\xff\xd8\xffjpeg\xff\xd9").decode()
    call=AsyncMock(return_value={"ok":True,"result":{"message_id":123,"photo":[{"file_id":"secret-photo"}]}})
    monkeypatch.setattr(support,"bot_call",call)
    row=await support.deliver(user,support.SupportRequest(clientId=uuid4(),text="help",image=jpeg))
    assert call.call_args.args[0]=="sendPhoto" and row["photo"]
    assert "secret-photo" not in str(await support.inbox(user))
    with pytest.raises(HTTPException) as exc:
        await support.screenshot(1,"bob")
    assert exc.value.status_code==404
    assert call.await_count==2
