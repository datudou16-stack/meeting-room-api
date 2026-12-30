import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp, createMemoryStore } from "../src/app.js";

let server;
let baseUrl;

before(async () => {
  const app = createApp(createMemoryStore());
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test("健康检查返回服务状态", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "meeting-room-api"
  });
});

test("可以查询会议室并创建预约", async () => {
  const roomsResponse = await fetch(
    `${baseUrl}/api/rooms?date=2035-06-15&startTime=10:00&endTime=11:00`
  );
  const roomsBody = await roomsResponse.json();
  assert.equal(roomsResponse.status, 200);
  assert.equal(roomsBody.rooms.length, 4);
  assert.equal(roomsBody.rooms.every((room) => room.available), true);

  const createResponse = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "haitang",
      date: "2035-06-15",
      startTime: "10:00",
      endTime: "11:00",
      organizer: "测试用户",
      title: "项目评审"
    })
  });
  const createBody = await createResponse.json();

  assert.equal(createResponse.status, 201);
  assert.equal(createBody.reservation.roomName, "海棠厅");

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-06-15`);
  const listBody = await listResponse.json();
  assert.equal(listBody.reservations.length, 1);
  assert.equal(listBody.reservations[0].title, "项目评审");
});

test("拒绝同一会议室的重叠预约", async () => {
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "haitang",
      date: "2035-06-15",
      startTime: "10:30",
      endTime: "11:30",
      organizer: "另一用户",
      title: "冲突会议"
    })
  });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.match(body.error, /已被预约/);
});

test("拒绝不合法的时间段", async () => {
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "xinghe",
      date: "2035-06-16",
      startTime: "12:00",
      endTime: "11:00",
      organizer: "测试用户",
      title: "错误时间"
    })
  });

  assert.equal(response.status, 400);
});

async function createReservation(payload) {
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return { response, body: await response.json() };
}

test("取消预约成功返回 204 并释放会议室时段", async () => {
  const { response: createResponse, body: createBody } = await createReservation({
    roomId: "haitang",
    date: "2035-06-20",
    startTime: "09:00",
    endTime: "10:00",
    organizer: "测试用户",
    title: "待取消会议"
  });
  assert.equal(createResponse.status, 201);
  const reservationId = createBody.reservation.id;

  const deleteResponse = await fetch(`${baseUrl}/api/reservations/${reservationId}`, {
    method: "DELETE"
  });
  assert.equal(deleteResponse.status, 204);
  assert.equal(await deleteResponse.text(), "");

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-06-20`);
  const listBody = await listResponse.json();
  assert.equal(listBody.reservations.length, 0);

  const roomsResponse = await fetch(
    `${baseUrl}/api/rooms?date=2035-06-20&startTime=09:00&endTime=10:00`
  );
  const roomsBody = await roomsResponse.json();
  const haitang = roomsBody.rooms.find((room) => room.id === "haitang");
  assert.equal(haitang.available, true);

  const { response: recreateResponse } = await createReservation({
    roomId: "haitang",
    date: "2035-06-20",
    startTime: "09:00",
    endTime: "10:00",
    organizer: "测试用户",
    title: "重新预约"
  });
  assert.equal(recreateResponse.status, 201);
});

test("重复取消同一预约第二次返回 404", async () => {
  const { response: createResponse, body: createBody } = await createReservation({
    roomId: "xinghe",
    date: "2035-06-21",
    startTime: "14:00",
    endTime: "15:00",
    organizer: "测试用户",
    title: "重复取消会议"
  });
  assert.equal(createResponse.status, 201);
  const reservationId = createBody.reservation.id;

  const firstDelete = await fetch(`${baseUrl}/api/reservations/${reservationId}`, {
    method: "DELETE"
  });
  assert.equal(firstDelete.status, 204);

  const secondDelete = await fetch(`${baseUrl}/api/reservations/${reservationId}`, {
    method: "DELETE"
  });
  const secondBody = await secondDelete.json();
  assert.equal(secondDelete.status, 404);
  assert.equal(secondBody.error, "预约不存在或已取消");
});

test("取消不存在的预约返回 404", async () => {
  const response = await fetch(
    `${baseUrl}/api/reservations/00000000-0000-4000-8000-000000000000`,
    { method: "DELETE" }
  );
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error, "预约不存在或已取消");
});

test("取消预约时 ID 格式不合法或缺失返回 400", async () => {
  for (const reservationId of ["abc", "123", "not-a-uuid"]) {
    const response = await fetch(`${baseUrl}/api/reservations/${reservationId}`, {
      method: "DELETE"
    });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(body.error, "预约 ID 格式不合法");
  }

  const missingIdResponse = await fetch(`${baseUrl}/api/reservations`, { method: "DELETE" });
  const missingIdBody = await missingIdResponse.json();
  assert.equal(missingIdResponse.status, 400);
  assert.equal(missingIdBody.error, "预约 ID 格式不合法");
});

test("取消一条预约不影响同一天的其他预约", async () => {
  const { response: firstResponse, body: firstBody } = await createReservation({
    roomId: "haitang",
    date: "2035-06-22",
    startTime: "09:00",
    endTime: "10:00",
    organizer: "测试用户",
    title: "待取消会议"
  });
  const { response: secondResponse } = await createReservation({
    roomId: "xinghe",
    date: "2035-06-22",
    startTime: "09:00",
    endTime: "10:00",
    organizer: "测试用户",
    title: "保留会议"
  });
  assert.equal(firstResponse.status, 201);
  assert.equal(secondResponse.status, 201);

  const deleteResponse = await fetch(
    `${baseUrl}/api/reservations/${firstBody.reservation.id}`,
    { method: "DELETE" }
  );
  assert.equal(deleteResponse.status, 204);

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-06-22`);
  const listBody = await listResponse.json();
  assert.equal(listBody.reservations.length, 1);
  assert.equal(listBody.reservations[0].title, "保留会议");
  assert.equal(listBody.reservations[0].roomId, "xinghe");

  const roomsResponse = await fetch(
    `${baseUrl}/api/rooms?date=2035-06-22&startTime=09:00&endTime=10:00`
  );
  const roomsBody = await roomsResponse.json();
  const xinghe = roomsBody.rooms.find((room) => room.id === "xinghe");
  assert.equal(xinghe.available, false);
});
