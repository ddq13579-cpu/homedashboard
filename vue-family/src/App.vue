<template>
  <main class="admin-page">
    <h1>家庭看板管理后台</h1>
    <el-alert v-if="editingArchivedEvent" title="正在修改归档事件；保存后仍保持归档状态。" type="info" :closable="false" class="trip-note" />
    <el-form :model="form" label-width="84px" @submit.prevent="submitEvent(false)">
      <el-form-item label="类型">
        <el-select v-model="form.event_type">
          <el-option label="单次事件" value="single" />
          <el-option label="周期事件" value="recurring" />
          <el-option label="出差" value="trip" />
        </el-select>
      </el-form-item>
      <el-form-item label="事件标题" v-if="form.event_type !== 'trip'">
        <el-input v-model="form.title" placeholder="如：孩子疫苗或者兴趣班" />
      </el-form-item>

      <template v-if="form.event_type === 'trip'">
        <el-form-item label="出差人员">
          <el-radio-group v-model="form.person">
            <el-radio value="father">爸爸</el-radio>
            <el-radio value="mother">妈妈</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="出差地点"><el-input v-model="form.location" placeholder="例如：上海、北京" /></el-form-item>
        <el-form-item label="出发时间">
          <div class="picker-stack">
            <el-date-picker v-model="form.departure_date" type="date" value-format="YYYY-MM-DD" placeholder="出发日期" :editable="false" :clearable="false" class="compact-picker" />
            <el-time-picker v-model="form.departure_time" format="HH:mm" value-format="HH:mm" placeholder="出发时间" :editable="false" class="time-input" />
          </div>
        </el-form-item>
        <el-form-item label="回家时间">
          <div class="picker-stack">
            <el-date-picker v-model="form.return_date" type="date" value-format="YYYY-MM-DD" placeholder="回家日期" :editable="false" :clearable="false" class="compact-picker" />
            <el-time-picker v-model="form.return_time" format="HH:mm" value-format="HH:mm" placeholder="回家时间" :editable="false" class="time-input" />
          </div>
        </el-form-item>
      </template>

      <template v-else>
        <template v-if="form.event_type === 'recurring'">
          <el-form-item label="重复频率">
            <el-select v-model="form.repeat_type"><el-option label="每周重复" value="weekly" /><el-option label="每月重复" value="monthly" /><el-option label="中国大陆工作日" value="working_days" /></el-select>
          </el-form-item>
          <el-form-item v-if="form.repeat_type === 'weekly'" label="选择星期">
            <el-checkbox-group v-model="form.repeat_days">
              <el-checkbox v-for="day in weekdays" :key="day.value" :value="day.value">{{ day.label }}</el-checkbox>
            </el-checkbox-group>
            <el-checkbox :model-value="form.repeat_days.length === weekdays.length" @change="toggleAllWeekdays">每天</el-checkbox>
            <el-checkbox v-model="form.exclude_public_holidays">排除法定节假日</el-checkbox>
          </el-form-item>
          <el-form-item v-if="form.repeat_type === 'monthly'" label="选择日期">
            <el-checkbox-group v-model="form.repeat_dates" class="monthly-date-grid">
              <el-checkbox v-for="date in monthDates" :key="date" :value="date">{{ date }}日</el-checkbox>
            </el-checkbox-group>
            <el-checkbox :model-value="form.repeat_dates.length === monthDates.length" @change="toggleAllMonthDates">每月每天</el-checkbox>
            <div class="repeat-hint">当月没有所选日期时，该月跳过这次提醒。</div>
          </el-form-item>
        </template>
        <el-form-item label="开始时间">
          <div class="picker-stack">
            <el-date-picker v-model="form.start_date" type="date" value-format="YYYY-MM-DD" :editable="false" :clearable="false" class="compact-picker" />
            <el-time-picker v-model="form.start_time" format="HH:mm" value-format="HH:mm" :editable="false" class="time-input" />
          </div>
        </el-form-item>
        <el-form-item v-if="form.event_type === 'recurring'" label="重复结束日期">
          <el-date-picker v-model="form.recurrence_end_date" type="date" value-format="YYYY-MM-DD" :editable="false" :clearable="false" class="compact-picker" />
        </el-form-item>
      </template>
      <el-form-item>
        <template v-if="editingEventId !== null">
          <el-button type="primary" :loading="saving" @click="submitEvent(false)">更改</el-button>
          <el-button type="primary" plain :loading="saving" @click="submitEvent(true)">更改并在明日事件里提醒</el-button>
          <el-button @click="cancelEdit">取消</el-button>
        </template>
        <template v-else>
          <el-button type="primary" native-type="submit" :loading="saving">保存</el-button>
          <el-button v-if="form.event_type !== 'trip'" :loading="saving" @click="submitEvent(true)">保存并在明日事件里提醒</el-button>
        </template>
      </el-form-item>
    </el-form>

    <el-divider>当前活动列表</el-divider>
    <div class="event-list" v-if="eventList.length">
      <div v-for="row in eventList" :key="row.id" class="event-card">
        <div class="event-head">
          <div class="event-name">{{ row.event_type === 'trip' ? tripSummary(row) : (row.title || '未命名活动') }}</div>
          <div class="event-actions">
            <el-button type="primary" size="small" @click="editEvent(row)">修改</el-button>
            <el-button type="warning" size="small" @click="archiveEvent(row.id)">归档</el-button>
            <el-button type="danger" size="small" @click="deleteEvent(row.id)">删除</el-button>
          </div>
        </div>
        <div class="event-date-row">
          <span class="event-date-label">开始：</span>
          <span>{{ row.event_type === 'trip' ? formatDate(row.trip_departure_at || row.start_time) : formatDate(row.start_time) }}</span>
        </div>
        <div class="event-date-row">
          <span class="event-date-label">结束：</span>
          <span>{{ row.event_type === 'trip' ? formatDate(row.trip_return_at || row.end_time) : (row.event_type === 'recurring' ? row.recurrence_end_date : formatDate(row.end_time)) }}</span>
        </div>
      </div>
    </div>
    <div v-else class="empty-list">暂无活动</div>

    <el-divider>归档事件</el-divider>
    <el-button :loading="loadingArchived" @click="toggleArchivedEvents">
      {{ archivedListOpen ? '收起归档事件' : '查看归档事件' }}
    </el-button>
    <div v-if="archivedListOpen" class="event-list archived-list">
      <div v-for="row in archivedEventList" :key="row.id" class="event-card archived-card">
        <div class="event-head">
          <div class="event-name">{{ row.event_type === 'trip' ? tripSummary(row) : (row.title || '未命名活动') }}</div>
          <div class="event-actions">
            <el-button type="primary" size="small" @click="editEvent(row)">修改</el-button>
            <el-button type="danger" size="small" :loading="deletingArchivedId === row.id" @click="deleteArchivedEvent(row)">永久删除</el-button>
          </div>
        </div>
        <div class="event-date-row">
          <span class="event-date-label">归档时间：</span>
          <span>{{ formatDateTime(row.archived_at) || '未知' }}</span>
        </div>
        <div class="event-date-row">
          <span class="event-date-label">事件时间：</span>
          <span>{{ row.event_type === 'trip' ? `${formatDateTime(row.trip_departure_at || row.start_time)} ～ ${formatDateTime(row.trip_return_at || row.end_time)}` : `${formatDateTime(row.start_time)} ～ ${row.event_type === 'recurring' ? row.recurrence_end_date : formatDateTime(row.end_time)}` }}</span>
        </div>
      </div>
      <div v-if="!archivedEventList.length" class="empty-list">暂无归档事件</div>
    </div>
  </main>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch, nextTick } from 'vue';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';

const weekdays = [{ value: 1, label: '周一' }, { value: 2, label: '周二' }, { value: 3, label: '周三' }, { value: 4, label: '周四' }, { value: 5, label: '周五' }, { value: 6, label: '周六' }, { value: 0, label: '周日' }];
const monthDates = Array.from({ length: 31 }, (_, index) => index + 1);
axios.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      ElMessage.warning('未登录或登录已失效，请重新输入用户名和密码后再操作。');
    }
    return Promise.reject(error);
  }
);
const createBlankForm = () => ({
  title: '',
  event_type: 'single',
  start_date: '',
  start_time: '',
  recurrence_end_date: '',
  is_all_day: false,
  repeat_type: 'weekly',
  repeat_days: [],
  exclude_public_holidays: false,
  repeat_dates: [],
  person: 'father',
  location: '',
  departure_date: '',
  departure_time: '',
  return_date: '',
  return_time: ''
});
const form = ref(createBlankForm());
const eventList = ref([]);
const archivedEventList = ref([]);
const archivedListOpen = ref(false);
const loadingArchived = ref(false);
const deletingArchivedId = ref(null);
const saving = ref(false);
const editingEventId = ref(null);
const editingArchivedEvent = ref(false);
let viewportMeta;
let viewportContent;
let viewportResetTimer;

const fetchEvents = async () => {
  try { eventList.value = (await axios.get('/api/admin/events')).data; }
  catch { ElMessage.error('获取列表失败'); }
};
const fetchArchivedEvents = async () => {
  loadingArchived.value = true;
  try { archivedEventList.value = (await axios.get('/api/admin/archived-events')).data; }
  catch { ElMessage.error('获取归档列表失败'); }
  finally { loadingArchived.value = false; }
};
const toggleArchivedEvents = async () => {
  archivedListOpen.value = !archivedListOpen.value;
  if (archivedListOpen.value) await fetchArchivedEvents();
};
const toDateTime = (date, time) => `${date} ${time}:00`;

const resetForm = () => {
  form.value = createBlankForm();
  editingEventId.value = null;
  editingArchivedEvent.value = false;
};

const getDateValue = (value) => value ? String(value).slice(0, 10) : '';
const getTimeValue = (value) => value ? String(value).slice(11, 16) : '';

const editEvent = (row) => {
  editingEventId.value = row.id;
  editingArchivedEvent.value = Boolean(row.archived);
  if (row.event_type === 'trip') {
    form.value = {
      ...createBlankForm(),
      event_type: 'trip',
      person: row.person || 'father',
      location: String(row.title || '').replace(new RegExp(`^${(row.person === 'mother' ? '妈妈' : '爸爸')}出差`), '').trim() || '',
      departure_date: getDateValue(row.trip_departure_at || row.start_time),
      departure_time: getTimeValue(row.trip_departure_at || row.start_time),
      return_date: getDateValue(row.trip_return_at || row.end_time),
      return_time: getTimeValue(row.trip_return_at || row.end_time)
    };
    return;
  }

  const base = {
    ...createBlankForm(),
    title: row.title || '',
    event_type: row.event_type || 'single',
    start_date: getDateValue(row.start_time),
    start_time: getTimeValue(row.start_time),
    recurrence_end_date: row.recurrence_end_date || '',
    is_all_day: Boolean(row.is_all_day),
    repeat_type: row.repeat_type || 'weekly',
    repeat_days: Array.isArray(row.repeat_days) ? row.repeat_days : [],
    exclude_public_holidays: Boolean(row.exclude_public_holidays),
    repeat_dates: Array.isArray(row.repeat_dates) ? row.repeat_dates : []
  };
  form.value = base;
};

const cancelEdit = () => {
  resetForm();
};

const formatDate = (dateTime) => {
  if (!dateTime) return '';
  return String(dateTime).split(' ')[0];
};

const formatDateTime = (dateTime) => {
  if (!dateTime) return '';
  const value = String(dateTime).trim();
  return value.length >= 16 ? value.slice(0, 16).replace('T', ' ') : value;
};

const tripSummary = (row) => {
  if (row.event_type !== 'trip') return row.title || '未命名活动';
  const person = row.person === 'mother' ? '妈妈' : '爸爸';
  const departure = row.trip_departure_at ? formatDateTime(row.trip_departure_at) : formatDateTime(row.start_time);
  const returnAt = row.trip_return_at ? formatDateTime(row.trip_return_at) : formatDateTime(row.end_time);
  const locationText = String(row.title || '').replace(new RegExp(`^${person}出差`), '').trim();
  const suffix = locationText ? `${locationText}` : '出差';
  return `${person}：${suffix}（${departure} ～ ${returnAt}）`;
};

const toggleAllWeekdays = (checked) => {
  form.value.repeat_days = checked ? weekdays.map((day) => day.value) : [];
};
const toggleAllMonthDates = (checked) => {
  form.value.repeat_dates = checked ? [...monthDates] : [];
};

const submitEvent = async (tomorrowReminder) => {
  saving.value = true;
  try {
    if (editingEventId.value) {
      if (form.value.event_type === 'trip') {
        await axios.put(`/api/trips/${editingEventId.value}`, {
          person: form.value.person,
          location: form.value.location,
          departure_date: form.value.departure_date,
          departure_time: form.value.departure_time,
          return_date: form.value.return_date,
          return_time: form.value.return_time,
          tomorrow_reminder: tomorrowReminder
        });
      } else {
        const payload = {
          title: form.value.title,
          event_type: form.value.event_type,
          start_time: toDateTime(form.value.start_date, form.value.start_time),
          is_all_day: form.value.is_all_day,
          tomorrow_reminder: tomorrowReminder
        };
        if (form.value.event_type === 'recurring') {
          payload.recurrence_end_date = form.value.recurrence_end_date;
          payload.repeat_type = form.value.repeat_type;
          payload.repeat_days = form.value.repeat_days;
          payload.exclude_public_holidays = form.value.exclude_public_holidays;
          payload.repeat_dates = form.value.repeat_dates;
        }
        await axios.put(`/api/events/${editingEventId.value}`, payload);
      }
      ElMessage.success('修改成功');
      resetForm();
      await fetchEvents();
      if (archivedListOpen.value) await fetchArchivedEvents();
      return;
    }

    if (form.value.event_type === 'trip') {
      await axios.post('/api/trips', {
        person: form.value.person,
        location: form.value.location,
        departure_date: form.value.departure_date,
        departure_time: form.value.departure_time,
        return_date: form.value.return_date,
        return_time: form.value.return_time
      });
    } else {
      const payload = {
        title: form.value.title,
        event_type: form.value.event_type,
        start_time: toDateTime(form.value.start_date, form.value.start_time),
        is_all_day: form.value.is_all_day,
        tomorrow_reminder: tomorrowReminder
      };
      if (form.value.event_type === 'recurring') {
        payload.recurrence_end_date = form.value.recurrence_end_date;
        payload.repeat_type = form.value.repeat_type;
        payload.repeat_days = form.value.repeat_days;
        payload.exclude_public_holidays = form.value.exclude_public_holidays;
        payload.repeat_dates = form.value.repeat_dates;
      }
      await axios.post('/api/events', payload);
    }
    ElMessage.success('保存成功');
    await fetchEvents();
  } catch (error) {
    const message = error.response?.data?.error || error.message;
    ElMessage.error(`操作失败：${message}`);
  } finally { saving.value = false; }
};

const archiveEvent = async (id) => {
  try {
    await ElMessageBox.confirm('确认归档？', '确认归档', { type: 'warning' });
    await axios.post(`/api/events/${id}/archive`);
    ElMessage.success('归档成功');
    await fetchEvents();
  } catch (error) { if (error !== 'cancel' && error !== 'close') ElMessage.error('归档失败'); }
};

const deleteEvent = async (id) => {
  try {
    await ElMessageBox.confirm('确认删除？', '确认删除', { type: 'warning' });
    await axios.delete(`/api/events/${id}`);
    ElMessage.success('删除成功');
    await fetchEvents();
  } catch (error) { if (error !== 'cancel' && error !== 'close') ElMessage.error('删除失败'); }
};
const deleteArchivedEvent = async (row) => {
  const trip = row.event_type === 'trip';
  try {
    await ElMessageBox.confirm(
      trip ? '这将永久删除整趟出差记录，且无法恢复。确认继续？' : '这将永久删除该归档事件，且无法恢复。确认继续？',
      '永久删除归档事件',
      { type: 'warning', confirmButtonText: '永久删除', cancelButtonText: '取消' }
    );
    deletingArchivedId.value = row.id;
    await axios.delete(`/api/events/${row.id}`);
    ElMessage.success(trip ? '出差记录已永久删除' : '归档事件已永久删除');
    await fetchArchivedEvents();
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') ElMessage.error('删除归档事件失败');
  } finally { deletingArchivedId.value = null; }
};
// Ensure date inputs are readonly to avoid mobile soft keyboard
const setDateInputsReadonly = () => {
  nextTick(() => {
    document.querySelectorAll('input.el-input__inner').forEach((input) => {
      if (input.closest('.el-date-picker')) {
        input.readOnly = true;
        input.setAttribute('readonly', '');
      }
    });
  });
};

const resetMobileViewport = () => {
  if (!viewportMeta || !window.matchMedia('(max-width: 600px)').matches) return;

  window.clearTimeout(viewportResetTimer);
  viewportResetTimer = window.setTimeout(() => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) return;

    viewportMeta.setAttribute('content', `${viewportContent}, maximum-scale=1`);
    window.setTimeout(() => viewportMeta.setAttribute('content', viewportContent), 100);
  });
};

onMounted(() => {
  fetchEvents();
  setDateInputsReadonly();
  viewportMeta = document.querySelector('meta[name="viewport"]');
  viewportContent = viewportMeta?.getAttribute('content') || 'width=device-width, initial-scale=1.0';
  document.addEventListener('focusout', resetMobileViewport);
});

onBeforeUnmount(() => {
  window.clearTimeout(viewportResetTimer);
  document.removeEventListener('focusout', resetMobileViewport);
});

// Re-apply readonly if form layout changes (e.g. switching event type)
watch(() => form.value.event_type, () => {
  setDateInputsReadonly();
});
</script>

<style scoped>
.admin-page { max-width: 100%; width: 100%; margin: 0 auto; padding: 10px 8px 20px; overflow-y: auto; overflow-x: hidden; box-sizing: border-box; }
h1 { text-align: center; margin-bottom: 12px; font-size: 22px; }
.trip-note { margin: 0 0 10px 0; width: auto; }
.login-hint { margin: 0 0 12px 0; }
.picker-stack { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.compact-picker { flex: 1 1 126px; min-width: 110px; }
.time-input { width: 102px; }
.date-divider { margin: 0 2px; color: var(--el-text-color-secondary); }
.monthly-date-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: 100%; }
.repeat-hint { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; }
@media (max-width: 600px) {
  .admin-page { padding: 8px 6px 16px; }
  .picker-stack { flex-direction: column; align-items: stretch; }
  .time-input { width: 100%; }
  .date-divider { display: none; }
  :deep(.el-input__inner),
  :deep(.el-textarea__inner),
  :deep(.el-select__selected-item) { font-size: 16px; }
}
.event-list { display: flex; flex-direction: column; gap: 10px; }
.event-card {
  background: #fff;
  border: 1px solid var(--el-border-color-light, #e4e7ed);
  border-radius: 10px;
  padding: 10px 12px;
  box-sizing: border-box;
}
.event-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.event-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.event-name {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.event-date-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--el-text-color-regular, #606266);
}
.event-date-label { color: var(--el-text-color-secondary, #909399); }
.empty-list {
  padding: 18px 12px;
  text-align: center;
  color: var(--el-text-color-secondary, #909399);
  border: 1px dashed var(--el-border-color-light, #e4e7ed);
  border-radius: 10px;
  background: #fafafa;
}
</style>
